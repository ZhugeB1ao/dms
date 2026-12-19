import { api } from '@/shared/api/http.ts'
import { env } from '@/config/env.ts'
import type { User } from '@/shared/types/domain.ts'
import {
  fetchNames,
  fromDocumentDetail,
  fromDocumentHistory,
  fromDocumentPage,
  toDocumentParams,
  toDraftRequest,
  type WireDocument,
  type WireDocumentPage,
  type WireHistoryEntry,
} from './documentWire.ts'
import type {
  DocumentAttachment,
  DocumentExportFormat,
  DocumentExportQuery,
  DocumentDetail,
  DocumentPage,
  DocumentQuery,
  DraftInput,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

function parseContentDispositionFileName(
  headers: unknown,
  fallback: string,
): string {
  const headerObj = headers as
    | { get?: (name: string) => string | null; 'content-disposition'?: unknown }
    | undefined
  const raw =
    typeof headerObj?.get === 'function'
      ? headerObj.get('content-disposition')
      : headerObj?.['content-disposition']
  if (typeof raw !== 'string') return fallback
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;\s]+)/i.exec(raw)
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1]).replace(/[/\\]/g, '')
      if (decoded) return decoded
    } catch {
      /* Ignore malformed percent encoding */
    }
  }
  const plainMatch = /filename\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(raw)
  const name = (plainMatch?.[1] ?? plainMatch?.[2] ?? '').replace(/[/\\]/g, '')
  return name || fallback
}

async function decodeBlobError(error: unknown): Promise<unknown> {
  if (
    !error ||
    typeof error !== 'object' ||
    !('response' in error) ||
    !error.response ||
    typeof error.response !== 'object'
  ) {
    return error
  }
  const response = error.response as { data?: unknown }
  const blob = response.data
  if (!blob || typeof (blob as Blob).text !== 'function') return error
  try {
    const parsed: unknown = JSON.parse(await (blob as Blob).text())
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        ...(error as Record<string, unknown>),
        response: { ...response, data: parsed },
      }
    }
  } catch {
    /* Non-JSON error body; keep original error */
  }
  return error
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  let scheduled = false
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.append(link)
    link.click()
    link.remove()
    // Defer revocation so Chromium finishes initiating the async blob download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    scheduled = true
  } finally {
    if (!scheduled) URL.revokeObjectURL(url)
  }
}

export const documentsApi = {
  async list(
    params: DocumentQuery,
    signal?: AbortSignal,
  ): Promise<DocumentPage> {
    if (!env.mockEnabled) {
      const { data } = await api.get<WireDocumentPage>('/documents', {
        params: toDocumentParams(params),
        signal,
      })
      return fromDocumentPage(data, signal)
    }
    const { data } = await api.get<DocumentPage>('/documents', {
      params,
      signal,
    })
    if (!Array.isArray(data?.content) || !Number.isFinite(data.totalPages))
      throw new Error('Unexpected /documents response')
    return data
  },
  async get(
    id: number,
    signal?: AbortSignal,
    user?: User | null,
  ): Promise<DocumentDetail> {
    const url = `/documents/${id}`
    if (env.mockEnabled)
      return (await api.get<DocumentDetail>(url, { signal })).data
    const { data } = await api.get<WireDocument>(url, { signal })
    return fromDocumentDetail(data, signal, user)
  },
  async create(
    input: DraftInput,
    signal?: AbortSignal,
  ): Promise<DocumentDetail> {
    const url = '/documents'
    if (env.mockEnabled)
      return (await api.post<DocumentDetail>(url, input, { signal })).data
    const { data } = await api.post<WireDocument>(url, toDraftRequest(input), {
      signal,
    })
    return fromDocumentDetail(data, signal)
  },
  async update(
    id: number,
    input: DraftInput & { version?: number },
    signal?: AbortSignal,
  ): Promise<DocumentDetail> {
    const url = `/documents/${id}`
    if (env.mockEnabled)
      return (await api.put<DocumentDetail>(url, input, { signal })).data
    const { data } = await api.put<WireDocument>(url, toDraftRequest(input), {
      signal,
    })
    return fromDocumentDetail(data, signal)
  },
  remove: async (
    id: number,
    version?: number,
    signal?: AbortSignal,
  ): Promise<void> => {
    await api.delete(`/documents/${id}`, {
      params: env.mockEnabled ? { version } : undefined,
      signal,
    })
  },
  async history(
    id: number,
    signal?: AbortSignal,
  ): Promise<StatusHistoryEntry[]> {
    const url = `/documents/${id}/history`
    if (env.mockEnabled)
      return (await api.get<StatusHistoryEntry[]>(url, { signal })).data
    const { data } = await api.get<WireHistoryEntry[]>(url, { signal })
    const names = data.length
      ? await fetchNames(id, signal)
      : new Map<number, string>()
    signal?.throwIfAborted()
    return fromDocumentHistory(data, names)
  },
  attachments: (id: number, signal?: AbortSignal) =>
    api
      .get<DocumentAttachment[]>(`/documents/${id}/attachments`, { signal })
      .then((r) => r.data),
  exportFile: async (
    format: DocumentExportFormat,
    params: DocumentExportQuery,
    signal?: AbortSignal,
  ): Promise<{ blob: Blob; fileName: string }> => {
    try {
      const response = await api.get<Blob>('/documents/export', {
        params: {
          ...(env.mockEnabled
            ? { ...params, docTypeId: params.documentTypeId }
            : toDocumentParams(params)),
          format,
        },
        responseType: 'blob',
        timeout: 60_000,
        signal,
      })
      return {
        blob: response.data,
        fileName: parseContentDispositionFileName(
          response.headers,
          `danh-sach-van-ban.${format}`,
        ),
      }
    } catch (error) {
      throw await decodeBlobError(error)
    }
  },
}
