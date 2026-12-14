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

// Adapter for document-service responses: they carry ids and backend statuses, without
// the view fields (lookups, version, createdBy, *Name) that the mocks already provide.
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
  approvalStep?: number | null
  sender?: string | null
  receivedDate?: string | null
  incoming?: BackendIncomingRaw | null
  createdAt?: string
  updatedAt?: string
  version?: number
  documentTypeName?: string
  issuingOrganizationName?: string
  departmentName?: string
  lookups?: DocumentDetail['lookups']
}

interface BackendIncomingRaw {
  originalNumber: string
  sendingOrganizationId?: number | null
  dueAt: string
  registeredBy: number
  assigneeId: number | null
  assignedBy: number | null
  instructions: string | null
  result: string | null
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
  comment?: string | null
  docNumberSnapshot?: string | null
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
const backendWorkflowActions: Record<string, StatusHistoryEntry['action']> = {
  SUBMIT: 'submit',
  APPROVE: 'approve',
  REJECT: 'reject',
  PUBLISH: 'publish',
  REVOKE: 'recall',
}
const backendIncomingActions: Record<
  string,
  StatusHistoryEntry['incomingAction']
> = {
  REGISTER: 'register',
  ASSIGN: 'assign',
  ACCEPT: 'accept',
  COMPLETE: 'complete',
}

// The document APIs only return account ids.
type Names = Map<number, string>

function fetchNames(id: number, signal?: AbortSignal): Promise<Names> {
  return api
    .get<{ id: number; name: string }[]>(`/documents/${id}/participants`, {
      signal,
    })
    .then(({ data }) => new Map(data.map(({ id, name }) => [id, name])))
    .catch(() => new Map<number, string>())
}

const nameOf = (names: Names, id: number | null | undefined) =>
  id ? (names.get(id) ?? `User #${id}`) : '—'

// SRS: cả hai bước đều là "Hoàn thành chờ công bố"; còn người giữ lượt thì đang chờ duyệt.
function viewStatus(raw: BackendDocumentRaw) {
  if (raw.status !== 'PENDING_PUBLICATION') return raw.status
  return raw.currentApproverId || raw.currentApproverDepartmentId
    ? 'PENDING_APPROVAL'
    : 'READY_TO_PUBLISH'
}

function mapIncoming(
  raw: BackendDocumentRaw,
  names: Names,
): IncomingProcessing | undefined {
  const incoming = raw.incoming
  if (!incoming) return undefined
  return {
    originalNumber: incoming.originalNumber,
    receivedDate: raw.receivedDate ?? '',
    dueAt: incoming.dueAt,
    registeredBy: nameOf(names, incoming.registeredBy),
    assignment: incoming.assigneeId
      ? {
          employeeId: incoming.assigneeId,
          employeeName: nameOf(names, incoming.assigneeId),
          assignedBy: nameOf(names, incoming.assignedBy),
          instructions: incoming.instructions ?? '',
        }
      : undefined,
    result: incoming.result ?? undefined,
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
  raw: BackendDocumentRaw,
  maps: CatalogMaps,
  names: Names = new Map(),
): DocumentSummary {
  if (!isRawBackendDocument(raw)) return raw as unknown as DocumentSummary
  const documentTypeId = raw.documentTypeId ?? raw.docTypeId ?? 0
  const docType = lookupOrFallback(maps.categories, documentTypeId, 'Type')
  const dept = lookupOrFallback(maps.departments, raw.departmentId, 'Dept')
  return {
    ...(raw as unknown as DocumentSummary),
    documentTypeId,
    issuingOrganizationId: raw.issuingOrganizationId ?? 0,
    status: viewStatus(raw),
    incoming: mapIncoming(raw, names),
    createdBy: raw.createdBy ?? raw.ownerId ?? 0,
    assigneeIds:
      raw.assigneeIds ??
      (raw.incoming?.assigneeId ? [raw.incoming.assigneeId] : []),
    documentTypeName: raw.documentTypeName ?? docType.name,
    departmentName: raw.departmentName ?? dept.name,
    documentNumber: raw.documentNumber ?? raw.docNumber ?? undefined,
    issuingOrganizationName: raw.issuingOrganizationName ?? raw.sender ?? '—',
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.updatedAt ?? raw.createdAt ?? '',
  }
}

function mapDetail(
  raw: BackendDocumentRaw,
  maps: CatalogMaps,
  names: Names = new Map(),
): DocumentDetail {
  if (raw.lookups && raw.documentTypeId !== undefined) {
    return raw as unknown as DocumentDetail
  }
  const summary = mapSummary(raw, maps, names)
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
    : {
        id: raw.incoming?.sendingOrganizationId ?? 0,
        name: raw.sender ?? '—',
        isActive: true,
      }
  return {
    ...summary,
    version: raw.version ?? 1,
    reviewerId: raw.currentApproverId ?? undefined,
    reviewerDepartmentId: raw.currentApproverDepartmentId ?? undefined,
    reviewerName: raw.currentApproverId
      ? nameOf(names, raw.currentApproverId)
      : raw.currentApproverDepartmentId
        ? `Any manager of ${lookupOrFallback(maps.departments, raw.currentApproverDepartmentId, 'Dept').name}`
        : undefined,
    approvalStep: raw.approvalStep,
    createdByName: names.get(summary.createdBy),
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

function mapHistoryEntry(
  raw: BackendHistoryRaw,
  names: Names,
): StatusHistoryEntry {
  const code = raw.action ?? ''
  return {
    ...raw,
    action: workflowActions.has(code)
      ? (code as StatusHistoryEntry['action'])
      : backendWorkflowActions[code],
    incomingAction: raw.incomingAction ?? backendIncomingActions[code],
    note:
      raw.note ??
      raw.comment ??
      (code === 'PUBLISH' ? (raw.docNumberSnapshot ?? undefined) : undefined),
    actorName:
      raw.actorName ??
      (raw.actorId !== undefined ? nameOf(names, raw.actorId) : 'System'),
    occurredAt: raw.occurredAt ?? raw.createdAt ?? '',
  }
}

export async function adaptDetail(
  raw: BackendDocumentRaw,
  signal?: AbortSignal,
): Promise<DocumentDetail> {
  if (!isRawBackendDocument(raw)) return raw as unknown as DocumentDetail
  const [maps, names] = await Promise.all([
    fetchCatalogMaps(signal),
    fetchNames(raw.id, signal),
  ])
  return mapDetail(raw, maps, names)
}

/** Lists only need names for incoming assignments; one lookup usually covers a page. */
export async function adaptSummaries<T extends BackendDocumentRaw>(
  rows: T[],
  signal?: AbortSignal,
): Promise<(T & DocumentSummary)[]> {
  if (!rows.some(isRawBackendDocument)) return rows as (T & DocumentSummary)[]
  const maps = await fetchCatalogMaps(signal)
  const names: Names = new Map()
  for (const row of rows) {
    const assignedBy = row.incoming?.assignedBy
    if (assignedBy && !names.has(assignedBy))
      for (const [id, name] of await fetchNames(row.id, signal))
        names.set(id, name)
  }
  return rows.map(
    (row) =>
      ({ ...row, ...mapSummary(row, maps, names) }) as T & DocumentSummary,
  )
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

async function fetchPage(
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<DocumentPage> {
  const { data } = await api.get<
    DocumentPage & { content: BackendDocumentRaw[] }
  >('/documents', { params, signal })
  // /api/documents is shared with the OCR file-service, which returns a bare array.
  if (!Array.isArray(data?.content) || !Number.isFinite(data.totalPages))
    throw new Error('Unexpected /documents response')
  return { ...data, content: await adaptSummaries(data.content, signal) }
}

export const documentsApi = {
  list: (params: DocumentQuery, signal?: AbortSignal) =>
    fetchPage(toQueryParams(params), signal),
  /** Search across every direction, with the API's own parameter names. */
  search: (
    params: Record<string, string | number>,
    signal?: AbortSignal,
  ): Promise<DocumentPage> => fetchPage(params, signal),
  get: (id: number, signal?: AbortSignal) =>
    api
      .get<BackendDocumentRaw>(`/documents/${id}`, { signal })
      .then((r) => adaptDetail(r.data, signal)),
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
      .then(async ({ data }) => {
        const unnamed = data.some(
          (row) => row.actorName === undefined && row.actorId !== undefined,
        )
        const names: Names = unnamed ? await fetchNames(id, signal) : new Map()
        return data.map((row) => mapHistoryEntry(row, names))
      }),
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
