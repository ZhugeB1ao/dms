import { api } from '@/shared/api/http.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import type {
  DocumentAttachment,
  DocumentDetail,
  DocumentDirection,
  DocumentExportFormat,
  DocumentExportQuery,
  DocumentPage,
  DocumentQuery,
  DocumentSummary,
  DraftInput,
  Lookup,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

// Adapter for BE-3 document-service responses that return docTypeId/ownerId/createdAt
// without mock-only fields (lookups, version, createdBy, *Name).
interface BackendDocumentRaw {
  id: number
  direction: DocumentDirection
  summary: string
  docTypeId?: number
  documentTypeId?: number
  urgencyId: number
  confidentialityId: number
  issuingOrganizationId?: number
  departmentId: number
  dossierId?: number | null
  ownerId?: number
  createdBy?: number
  assigneeIds?: number[]
  status: string
  docNumber?: string | null
  documentNumber?: string
  currentApproverId?: number | null
  createdAt?: string
  updatedAt?: string
  version?: number
  documentTypeName?: string
  issuingOrganizationName?: string
  departmentName?: string
  lookups?: DocumentDetail['lookups']
}

interface BackendHistoryRaw {
  id: number
  fromStatus: string | null
  toStatus: string
  actorName?: string
  actorId?: number
  occurredAt?: string
  createdAt?: string
  note?: string
  action?: string
  incomingAction?: StatusHistoryEntry['incomingAction']
  assigneeName?: string
  dueAt?: string
}

const workflowActions = new Set([
  'submit',
  'approve',
  'reject',
  'publish',
  'recall',
])

type CatalogMaps = {
  categories: Map<number, Lookup>
  departments: Map<number, Lookup>
}

async function fetchCatalogMaps(signal?: AbortSignal): Promise<CatalogMaps> {
  const [cats, depts] = await Promise.all([
    categoryApi.listActive(undefined, signal).catch(() => []),
    departmentApi.listActive(signal).catch(() => []),
  ])
  return {
    categories: new Map(
      cats.map((c) => [c.id, { id: c.id, name: c.name, isActive: c.isActive }]),
    ),
    departments: new Map(
      depts.map((d) => [
        d.id,
        { id: d.id, name: d.name, isActive: d.isActive },
      ]),
    ),
  }
}

function lookupOrFallback(
  map: Map<number, Lookup>,
  id: number,
  prefix: string,
): Lookup {
  if (!id) return { id: 0, name: '—', isActive: true }
  return map.get(id) ?? { id, name: `${prefix} #${id}`, isActive: true }
}

function isRawBackendDocument(raw: BackendDocumentRaw): boolean {
  return (
    raw.docTypeId !== undefined &&
    (raw.lookups === undefined || raw.documentTypeName === undefined)
  )
}

function mapSummary(
  raw: BackendDocumentRaw,
  maps: CatalogMaps,
): DocumentSummary {
  if (!isRawBackendDocument(raw)) return raw as unknown as DocumentSummary
  const documentTypeId = raw.documentTypeId ?? raw.docTypeId ?? 0
  const docType = lookupOrFallback(maps.categories, documentTypeId, 'Type')
  const dept = lookupOrFallback(maps.departments, raw.departmentId, 'Dept')
  return {
    ...(raw as unknown as DocumentSummary),
    documentTypeId,
    issuingOrganizationId: raw.issuingOrganizationId ?? 0,
    createdBy: raw.createdBy ?? raw.ownerId ?? 0,
    assigneeIds: raw.assigneeIds ?? [],
    documentTypeName: raw.documentTypeName ?? docType.name,
    departmentName: raw.departmentName ?? dept.name,
    issuingOrganizationName: raw.issuingOrganizationName ?? '—',
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.updatedAt ?? raw.createdAt ?? '',
  }
}

function mapDetail(raw: BackendDocumentRaw, maps: CatalogMaps): DocumentDetail {
  if (raw.lookups && raw.documentTypeId !== undefined) {
    return raw as unknown as DocumentDetail
  }
  const summary = mapSummary(raw, maps)
  const docType = lookupOrFallback(
    maps.categories,
    summary.documentTypeId,
    'Type',
  )
  const urgency = lookupOrFallback(maps.categories, raw.urgencyId, 'Urgency')
  const confidentiality = lookupOrFallback(
    maps.categories,
    raw.confidentialityId,
    'Confidentiality',
  )
  const dept = lookupOrFallback(maps.departments, raw.departmentId, 'Dept')
  const issuingOrg: Lookup = raw.issuingOrganizationId
    ? {
        id: raw.issuingOrganizationId,
        name:
          raw.issuingOrganizationName ?? `Org #${raw.issuingOrganizationId}`,
        isActive: true,
      }
    : { id: 0, name: '—', isActive: true }
  return {
    ...summary,
    version: raw.version ?? 1,
    documentNumber: raw.documentNumber ?? raw.docNumber ?? undefined,
    lookups: raw.lookups ?? {
      documentType: docType,
      urgency,
      confidentiality,
      issuingOrganization: issuingOrg,
      department: dept,
    },
  }
}

function toRequestBody<T extends DraftInput>(input: T) {
  return { ...input, docTypeId: input.documentTypeId }
}

function mapHistoryEntry(raw: BackendHistoryRaw): StatusHistoryEntry {
  const action =
    raw.action && workflowActions.has(raw.action)
      ? (raw.action as StatusHistoryEntry['action'])
      : undefined
  return {
    ...raw,
    action,
    actorName:
      raw.actorName ??
      (raw.actorId !== undefined ? `User #${raw.actorId}` : 'System'),
    occurredAt: raw.occurredAt ?? raw.createdAt ?? '',
  }
}

function toQueryParams(params: DocumentExportQuery | DocumentQuery) {
  return params.documentTypeId !== undefined
    ? { ...params, docTypeId: params.documentTypeId }
    : params
}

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

export const documentsApi = {
  list: (params: DocumentQuery, signal?: AbortSignal) => {
    return api
      .get<DocumentPage & { content: BackendDocumentRaw[] }>('/documents', {
        params: toQueryParams(params),
        signal,
      })
      .then(async (r) => {
        // /api/documents is shared with the OCR file-service, which returns a bare array.
        if (
          !Array.isArray(r.data?.content) ||
          !Number.isFinite(r.data.totalPages)
        )
          throw new Error('Unexpected /documents response')
        const needsEnrich = r.data.content.some(isRawBackendDocument)
        if (!needsEnrich) return r.data as DocumentPage
        const maps = await fetchCatalogMaps(signal)
        return {
          ...r.data,
          content: r.data.content.map((item) => mapSummary(item, maps)),
        }
      })
  },
  get: (id: number, signal?: AbortSignal) =>
    api
      .get<BackendDocumentRaw>(`/documents/${id}`, { signal })
      .then(async (r) => {
        if (!isRawBackendDocument(r.data))
          return r.data as unknown as DocumentDetail
        return mapDetail(r.data, await fetchCatalogMaps(signal))
      }),
  create: (input: DraftInput, signal?: AbortSignal) =>
    api
      .post<BackendDocumentRaw>('/documents', toRequestBody(input), { signal })
      .then(async (r) => {
        if (!isRawBackendDocument(r.data))
          return r.data as unknown as DocumentDetail
        return mapDetail(r.data, await fetchCatalogMaps(signal))
      }),
  update: (
    id: number,
    input: DraftInput & { version: number },
    signal?: AbortSignal,
  ) =>
    api
      .put<BackendDocumentRaw>(`/documents/${id}`, toRequestBody(input), {
        signal,
      })
      .then(async (r) => {
        if (!isRawBackendDocument(r.data))
          return r.data as unknown as DocumentDetail
        return mapDetail(r.data, await fetchCatalogMaps(signal))
      }),
  remove: async (
    id: number,
    version: number,
    signal?: AbortSignal,
  ): Promise<void> => {
    await api.delete(`/documents/${id}`, { params: { version }, signal })
  },
  history: (id: number, signal?: AbortSignal) =>
    api
      .get<BackendHistoryRaw[]>(`/documents/${id}/history`, { signal })
      .then((r) => r.data.map(mapHistoryEntry)),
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
        params: { ...toQueryParams(params), format },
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
