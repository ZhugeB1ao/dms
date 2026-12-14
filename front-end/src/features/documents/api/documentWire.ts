import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { organizationApi } from '@/features/organizations/api/organizationApi.ts'
import type {
  DocumentDetail,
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
}

const userLabel = (id: number) => `User #${id}`

export function toDocumentParams({
  documentTypeId,
  sort,
  ...params
}: DocumentQuery) {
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
    status: wire.status,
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
          registeredBy: userLabel(incoming.registeredBy),
          result: incoming.result ?? undefined,
          assignment:
            assigneeId == null
              ? undefined
              : {
                  employeeId: assigneeId,
                  employeeName: userLabel(assigneeId),
                  assignedBy:
                    incoming.assignedBy == null
                      ? '—'
                      : userLabel(incoming.assignedBy),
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
  return {
    ...page,
    content: page.content.map((row) => documentSummary(row, lookups)),
  }
}

export async function fromDocumentDetail(
  wire: WireDocument,
  signal?: AbortSignal,
): Promise<DocumentDetail> {
  const lookups = await loadLookups(signal, wire)
  const summary = documentSummary(wire, lookups)
  const category = (id: number) =>
    lookups.categories.find((entry) => entry.id === id) ?? fallbackLookup(id)
  const orgId = summary.issuingOrganizationId ?? 0
  return {
    ...summary,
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
    actorName: userLabel(entry.actorId),
    occurredAt: entry.createdAt,
    note: entry.comment ?? entry.docNumberSnapshot ?? undefined,
    docNumberSnapshot: entry.docNumberSnapshot ?? undefined,
    action: workflow[entry.action as keyof typeof workflow],
    incomingAction: incoming[entry.action as keyof typeof incoming],
  }))
}
