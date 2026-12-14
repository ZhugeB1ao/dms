import { api } from '@/shared/api/http.ts'
import { env } from '@/config/env.ts'
import {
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
  DocumentDetail,
  DocumentPage,
  DocumentQuery,
  DraftInput,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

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
  async get(id: number, signal?: AbortSignal): Promise<DocumentDetail> {
    const url = `/documents/${id}`
    if (env.mockEnabled)
      return (await api.get<DocumentDetail>(url, { signal })).data
    const { data } = await api.get<WireDocument>(url, { signal })
    return fromDocumentDetail(data, signal)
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
    return fromDocumentHistory(
      (await api.get<WireHistoryEntry[]>(url, { signal })).data,
    )
  },
  attachments: (id: number, signal?: AbortSignal) =>
    api
      .get<DocumentAttachment[]>(`/documents/${id}/attachments`, { signal })
      .then((r) => r.data),
}
