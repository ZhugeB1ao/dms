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
  IncomingProcessing,
  Lookup,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

// Adapter for BE-3 document-service responses that return docTypeId/ownerId/createdAt
// without mock-only fields (lookups, version, createdBy, *Name).
/** `incoming` as document-service sends it: flat, with account ids. */
interface BackendIncomingRaw {
  originalNumber: string
  dueAt: string
  registeredBy: number
  assigneeId?: number | null
  assignedBy?: number | null
  instructions?: string | null
  result?: string | null
}

export interface BackendDocumentRaw {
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
  currentApproverDepartmentId?: number | null
  revoked?: boolean
  receivedDate?: string | null
  sender?: string | null
  incoming?: BackendIncomingRaw | IncomingProcessing | null
  createdAt?: string
  updatedAt?: string
  version?: number
  documentTypeName?: string
  issuingOrganizationName?: string
  departmentName?: string
  lookups?: DocumentDetail['lookups']
}

export interface BackendHistoryRaw {
  id: number
  fromStatus: string | null
  toStatus: string
  action?: string
  actorId?: number
  comment?: string | null
  createdAt?: string
  assigneeId?: number | null
  dueAt?: string | null
}

const workflowActions = new Set([
  'submit',
  'approve',
  'reject',
  'publish',
  'revoke',
])
const incomingActions = new Set(['register', 'assign', 'accept', 'complete'])
const userName = (id: number) => `User #${id}`

// The screens read the assignee under `assignment`; document-service sends it flat.
function withIncoming(raw: BackendDocumentRaw): BackendDocumentRaw {
  const incoming = raw.incoming
  if (!incoming || typeof incoming.registeredBy !== 'number') return raw
  const flat = incoming as BackendIncomingRaw
  return {
    ...raw,
    incoming: {
      originalNumber: flat.originalNumber,
      receivedDate: raw.receivedDate ?? '',
      dueAt: flat.dueAt,
      registeredBy: userName(flat.registeredBy),
      assignment: flat.assigneeId
        ? {
            employeeId: flat.assigneeId,
            employeeName: userName(flat.assigneeId),
            assignedBy: userName(flat.assignedBy ?? 0),
            instructions: flat.instructions ?? '',
          }
        : undefined,
      result: flat.result ?? undefined,
    },
  }
}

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
  input: BackendDocumentRaw,
  maps: CatalogMaps,
): DocumentSummary {
  const raw = withIncoming(input)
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
    issuingOrganizationName: raw.issuingOrganizationName ?? raw.sender ?? '—',
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.updatedAt ?? raw.createdAt ?? '',
  }
}

function mapDetail(
  input: BackendDocumentRaw,
  maps: CatalogMaps,
): DocumentDetail {
  const raw = withIncoming(input)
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
    : { id: 0, name: raw.sender ?? '—', isActive: true }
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

export async function toDetail(
  raw: BackendDocumentRaw,
  signal?: AbortSignal,
): Promise<DocumentDetail> {
  if (!isRawBackendDocument(raw))
    return withIncoming(raw) as unknown as DocumentDetail
  return mapDetail(raw, await fetchCatalogMaps(signal))
}

export async function toPage(
  data: unknown,
  signal?: AbortSignal,
): Promise<DocumentPage> {
  const page = data as DocumentPage & { content: BackendDocumentRaw[] }
  // /api/documents is shared with the OCR file-service, which returns a bare array.
  if (!Array.isArray(page?.content) || !Number.isFinite(page.totalPages))
    throw new Error('Unexpected /documents response')
  const maps = page.content.some(isRawBackendDocument)
    ? await fetchCatalogMaps(signal)
    : { categories: new Map(), departments: new Map() }
  return { ...page, content: page.content.map((row) => mapSummary(row, maps)) }
}

function toRequestBody<T extends DraftInput>(input: T) {
  return { ...input, docTypeId: input.documentTypeId }
}

function mapHistoryEntry(raw: BackendHistoryRaw): StatusHistoryEntry {
  const name = raw.action?.toLowerCase() ?? ''
  return {
    id: raw.id,
    fromStatus: raw.fromStatus,
    toStatus: raw.toStatus,
    action: workflowActions.has(name)
      ? (name as StatusHistoryEntry['action'])
      : undefined,
    incomingAction: incomingActions.has(name)
      ? (name as StatusHistoryEntry['incomingAction'])
      : undefined,
    actorName: raw.actorId !== undefined ? userName(raw.actorId) : 'System',
    occurredAt: raw.createdAt ?? '',
    note: raw.comment ?? undefined,
    assigneeName: raw.assigneeId ? userName(raw.assigneeId) : undefined,
    dueAt: raw.dueAt ?? undefined,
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
  list: (params: DocumentQuery, signal?: AbortSignal) =>
    api
      .get('/documents', { params: toQueryParams(params), signal })
      .then((r) => toPage(r.data, signal)),
  get: (id: number, signal?: AbortSignal) =>
    api
      .get<BackendDocumentRaw>(`/documents/${id}`, { signal })
      .then((r) => toDetail(r.data, signal)),
  create: (input: DraftInput, signal?: AbortSignal) =>
    api
      .post<BackendDocumentRaw>('/documents', toRequestBody(input), { signal })
      .then((r) => toDetail(r.data, signal)),
  update: (
    id: number,
    input: DraftInput & { version: number },
    signal?: AbortSignal,
  ) =>
    api
      .put<BackendDocumentRaw>(`/documents/${id}`, toRequestBody(input), {
        signal,
      })
      .then((r) => toDetail(r.data, signal)),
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
