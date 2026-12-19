import { api } from '@/shared/api/http.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { organizationApi } from '@/features/organizations/api/organizationApi.ts'
import { isReceivedOnly } from '@/features/documents/permissions.ts'
import type { User } from '@/shared/types/domain.ts'
import type {
  DocumentDetail,
  DocumentExportQuery,
  DocumentDirection,
  DocumentPage,
  DocumentQuery,
  DocumentSummary,
  DraftInput,
  Lookup,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

export interface WireDocument {
  id: number
  direction: DocumentDirection
  summary: string
  ocrSnippet?: string | null
  docTypeId: number
  urgencyId: number
  confidentialityId: number
  departmentId: number
  ownerId: number
  dossierId: number | null
  docNumber: string | null
  revoked?: boolean
  issueDate?: string | null
  status: string
  currentApproverId: number | null
  currentApproverDepartmentId: number | null
  approvalStep: number | null
  createdAt: string
  incomingNumber: string | null
  receivedDate: string | null
  sender: string | null
  incoming: {
    originalNumber: string
    sendingOrganizationId: number | null
    dueAt: string
    registeredBy: number
    assigneeId: number | null
    assignedBy: number | null
    instructions: string | null
    result: string | null
  } | null
}

export type WireDocumentPage = Omit<DocumentPage, 'content'> & {
  content: WireDocument[]
}

export interface WireHistoryEntry {
  id: number
  fromStatus: string | null
  toStatus: string
  actorId: number
  createdAt: string
  comment: string | null
  docNumberSnapshot: string | null
  action: string
  // ASSIGN rows only.
  assigneeId?: number | null
  dueAt?: string | null
}

type Names = Map<number, string>

export function fetchNames(id: number, signal?: AbortSignal): Promise<Names> {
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
function viewStatus(raw: WireDocument) {
  if (raw.status !== 'PENDING_PUBLICATION') return raw.status
  return raw.currentApproverId || raw.currentApproverDepartmentId
    ? 'PENDING_APPROVAL'
    : 'READY_TO_PUBLISH'
}

export function toDocumentParams({
  documentTypeId,
  sort,
  ...params
}: DocumentQuery | DocumentExportQuery) {
  return {
    ...params,
    docTypeId: documentTypeId,
    ...(sort && {
      sort: 'createdAt',
      order: sort === 'oldest' ? 'asc' : 'desc',
    }),
  }
}

export function toDraftRequest(input: DraftInput) {
  return {
    direction: input.direction,
    summary: input.summary,
    docTypeId: input.documentTypeId,
    urgencyId: input.urgencyId,
    confidentialityId: input.confidentialityId,
    dossierId: input.dossierId,
    // The server honours this for Admin only.
    departmentId: input.departmentId,
  }
}

const fallbackLookup = (id: number, name = id ? `#${id}` : '—'): Lookup => ({
  id,
  name,
  isActive: false,
})

async function loadLookups(signal?: AbortSignal, detail?: WireDocument) {
  // Labels are supplementary. An unavailable catalog must not hide documents.
  const [categories, departments, organizations] = await Promise.all([
    categoryApi
      .listActive(detail ? undefined : 'DOC_TYPE', signal)
      .catch(() => []),
    departmentApi.listActive(signal).catch(() => []),
    detail?.incoming?.sendingOrganizationId
      ? organizationApi.listActive(signal).catch(() => [])
      : [],
  ])
  signal?.throwIfAborted()
  return { categories, departments, organizations }
}

type Lookups = Awaited<ReturnType<typeof loadLookups>>

function documentSummary(
  wire: WireDocument,
  lookups: Lookups,
  names: Names,
): DocumentSummary {
  if (
    !Number.isSafeInteger(wire?.id) ||
    !Number.isSafeInteger(wire.docTypeId) ||
    !Number.isSafeInteger(wire.ownerId) ||
    typeof wire.summary !== 'string'
  )
    throw new Error('Unexpected document response')

  const incoming = wire.incoming
  const assigneeId = incoming?.assigneeId
  const orgId = incoming?.sendingOrganizationId ?? undefined
  const type = lookups.categories.find((entry) => entry.id === wire.docTypeId)
  const dept = lookups.departments.find(
    (entry) => entry.id === wire.departmentId,
  )
  const org = lookups.organizations.find((entry) => entry.id === orgId)
  return {
    id: wire.id,
    direction: wire.direction,
    summary: wire.summary,
    ocrSnippet:
      typeof wire.ocrSnippet === 'string' ? wire.ocrSnippet : undefined,
    documentTypeId: wire.docTypeId,
    urgencyId: wire.urgencyId,
    confidentialityId: wire.confidentialityId,
    issuingOrganizationId: orgId,
    departmentId: wire.departmentId,
    dossierId: wire.dossierId,
    createdBy: wire.ownerId,
    assigneeIds: assigneeId == null ? [] : [assigneeId],
    status: viewStatus(wire),
    documentTypeName: type?.name ?? fallbackLookup(wire.docTypeId).name,
    departmentName: dept?.name ?? fallbackLookup(wire.departmentId).name,
    issuingOrganizationName:
      org?.name ?? wire.sender ?? fallbackLookup(orgId ?? 0).name,
    createdAt: wire.createdAt,
    documentNumber: wire.docNumber ?? undefined,
    issueDate: wire.issueDate ?? undefined,
    revoked: wire.revoked,
    incomingNumber: wire.incomingNumber ?? undefined,
    incoming: incoming
      ? {
          originalNumber: incoming.originalNumber,
          receivedDate: wire.receivedDate ?? '',
          dueAt: incoming.dueAt,
          registeredBy: nameOf(names, incoming.registeredBy),
          result: incoming.result ?? undefined,
          assignment:
            assigneeId == null
              ? undefined
              : {
                  employeeId: assigneeId,
                  employeeName: nameOf(names, assigneeId),
                  assignedBy:
                    incoming.assignedBy == null
                      ? '—'
                      : nameOf(names, incoming.assignedBy),
                  instructions: incoming.instructions ?? '',
                },
        }
      : undefined,
  }
}

export async function fromDocumentPage(
  page: WireDocumentPage,
  signal?: AbortSignal,
): Promise<DocumentPage> {
  if (
    !Array.isArray(page?.content) ||
    !Number.isFinite(page.totalPages) ||
    !Number.isFinite(page.totalElements)
  )
    throw new Error('Unexpected /documents response')
  if (!page.content.length) return { ...page, content: [] }
  const lookups = await loadLookups(signal)
  const names: Names = new Map()
  for (const row of page.content) {
    const assignment = row.incoming
    if (
      assignment?.assigneeId &&
      [assignment.assigneeId, assignment.assignedBy].some(
        (id) => id && !names.has(id),
      )
    ) {
      for (const [id, name] of await fetchNames(row.id, signal))
        names.set(id, name)
      signal?.throwIfAborted()
    }
  }
  return {
    ...page,
    content: page.content.map((row) => documentSummary(row, lookups, names)),
  }
}

export async function fromDocumentDetail(
  wire: WireDocument,
  signal?: AbortSignal,
  user?: User | null,
): Promise<DocumentDetail> {
  const skipParticipants =
    user != null &&
    isReceivedOnly(user, {
      status: viewStatus(wire),
      createdBy: wire.ownerId,
      departmentId: wire.departmentId,
    })
  const [lookups, names] = await Promise.all([
    loadLookups(signal, wire),
    skipParticipants
      ? Promise.resolve(new Map<number, string>())
      : fetchNames(wire.id, signal),
  ])
  signal?.throwIfAborted()
  const summary = documentSummary(wire, lookups, names)
  const category = (id: number) =>
    lookups.categories.find((entry) => entry.id === id) ?? fallbackLookup(id)
  const orgId = summary.issuingOrganizationId ?? 0
  return {
    ...summary,
    createdByName: names.get(wire.ownerId),
    reviewerName: wire.currentApproverId
      ? nameOf(names, wire.currentApproverId)
      : undefined,
    reviewerId: wire.currentApproverId ?? undefined,
    reviewerDepartmentId: wire.currentApproverDepartmentId ?? undefined,
    approvalStep: wire.approvalStep ?? undefined,
    lookups: {
      documentType: category(summary.documentTypeId),
      urgency: category(summary.urgencyId),
      confidentiality: category(summary.confidentialityId),
      department:
        lookups.departments.find(
          (entry) => entry.id === summary.departmentId,
        ) ?? fallbackLookup(summary.departmentId),
      issuingOrganization:
        lookups.organizations.find((entry) => entry.id === orgId) ??
        fallbackLookup(orgId, summary.issuingOrganizationName),
    },
  }
}

export function fromDocumentHistory(
  entries: WireHistoryEntry[],
  names: Names,
): StatusHistoryEntry[] {
  const workflow = {
    SUBMIT: 'submit',
    APPROVE: 'approve',
    REJECT: 'reject',
    PUBLISH: 'publish',
    REVOKE: 'recall',
  } as const
  const incoming = {
    REGISTER: 'register',
    ASSIGN: 'assign',
    ACCEPT: 'accept',
    COMPLETE: 'complete',
  } as const
  return entries.map((entry) => ({
    id: entry.id,
    fromStatus: entry.fromStatus,
    toStatus: entry.toStatus,
    actorName: nameOf(names, entry.actorId),
    occurredAt: entry.createdAt,
    note: entry.comment ?? entry.docNumberSnapshot ?? undefined,
    docNumberSnapshot: entry.docNumberSnapshot ?? undefined,
    action: workflow[entry.action as keyof typeof workflow],
    incomingAction: incoming[entry.action as keyof typeof incoming],
    assigneeName: entry.assigneeId
      ? nameOf(names, entry.assigneeId)
      : undefined,
    dueAt: entry.dueAt ?? undefined,
  }))
}
