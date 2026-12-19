import type { User } from '@/shared/types/domain.ts'
import { env } from '@/config/env.ts'
import type {
  DocumentDetail,
  DocumentSummary,
  IncomingCommand,
  WorkflowCommand,
} from '@/features/documents/types.ts'

type DocumentScope = Pick<
  DocumentDetail,
  | 'departmentId'
  | 'createdBy'
  | 'assigneeIds'
  | 'status'
  | 'incoming'
  | 'approvalStep'
  | 'reviewerId'
  | 'reviewerDepartmentId'
  | 'version'
>
export function canViewDocument(
  user: User | null,
  doc: DocumentScope,
): boolean {
  if (!user) return false
  const mock = env.mockEnabled || doc.version !== undefined
  if (!mock && doc.status === 'DRAFT' && String(doc.createdBy) !== user.id)
    return false
  return (
    user.roles.includes('ADMIN') ||
    (doc.status === 'PENDING_APPROVAL' &&
      doc.approvalStep != null &&
      holdsManagerTurn(user, doc)) ||
    (user.roles.includes('MANAGER') &&
      String(doc.departmentId) === user.departmentId) ||
    (user.roles.includes('EMPLOYEE') &&
      (doc.incoming
        ? String(doc.createdBy) === user.id ||
          String(doc.incoming.assignment?.employeeId) === user.id
        : String(doc.createdBy) === user.id ||
          doc.assigneeIds.some((id) => String(id) === user.id)))
  )
}
export function canEditDraft(user: User | null, doc: DocumentScope): boolean {
  if (!env.mockEnabled)
    return doc.status === 'DRAFT' && user?.id === String(doc.createdBy)
  return (
    doc.status === 'DRAFT' &&
    Boolean(
      user &&
      (user.roles.includes('ADMIN') ||
        (user.roles.includes('MANAGER') &&
          String(doc.departmentId) === user.departmentId) ||
        (user.roles.includes('EMPLOYEE') && String(doc.createdBy) === user.id)),
    )
  )
}
export const canDeleteDraft = canEditDraft

// Opened only because the published document was sent to the user's department:
// the server lets them read the current files, nothing else.
export function isReceivedOnly(
  user: User | null,
  doc: Pick<DocumentScope, 'status' | 'createdBy' | 'departmentId'>,
) {
  return (
    doc.status === 'PUBLISHED' &&
    !user?.roles.includes('ADMIN') &&
    String(doc.createdBy) !== user?.id &&
    String(doc.departmentId) !== user?.departmentId
  )
}

// The registrar may add scans (not replace or delete) until the work is done.
export function canAddIncomingScan(user: User | null, doc: DocumentScope) {
  return Boolean(
    doc.incoming &&
    String(doc.createdBy) === user?.id &&
    doc.status !== 'COMPLETED',
  )
}

export function canRegisterIncoming(user: User | null): boolean {
  return Boolean(user && user.departmentId)
}

export const isIncomingAssignableStatus = (status: string): boolean =>
  status === 'NEW' || status === 'ASSIGNED' || status === 'PROCESSING'

export function hasIncomingAuthority(
  user: User | null,
  doc: DocumentSummary,
  action: IncomingCommand['action'],
): boolean {
  if (!user || doc.direction !== 'INCOMING' || !doc.incoming) return false
  if (action === 'assign')
    return Boolean(
      user.roles.includes('ADMIN') ||
      (user.roles.includes('MANAGER') &&
        user.departmentId &&
        String(doc.departmentId) === user.departmentId),
    )
  return (
    user.roles.includes('EMPLOYEE') &&
    String(doc.incoming.assignment?.employeeId) === user.id
  )
}

export const incomingSourceStatus = {
  assign: 'NEW',
  accept: 'ASSIGNED',
  complete: 'PROCESSING',
} as const

export function canRunIncomingAction(
  user: User | null,
  doc: DocumentSummary,
  action: IncomingCommand['action'],
) {
  const validStatus =
    action === 'assign'
      ? isIncomingAssignableStatus(doc.status)
      : doc.status === incomingSourceStatus[action]
  return validStatus && hasIncomingAuthority(user, doc, action)
}

export function canUseApprovalInbox(user: User | null): boolean {
  return (
    user?.roles.some((role) => role === 'ADMIN' || role === 'MANAGER') ?? false
  )
}

export const workflowSourceStatus: Record<WorkflowCommand['action'], string> = {
  submit: 'DRAFT',
  approve: 'PENDING_APPROVAL',
  reject: 'PENDING_APPROVAL',
  publish: 'READY_TO_PUBLISH',
  recall: 'PUBLISHED',
}

// Nobody holds the turn any more: whoever may publish may also send it back.
const isApprovedUnpublished = (doc: DocumentDetail) =>
  doc.status === 'READY_TO_PUBLISH' ||
  (doc.status === 'PENDING_PUBLICATION' &&
    doc.reviewerId == null &&
    doc.reviewerDepartmentId == null)

export function hasWorkflowAuthority(
  user: User | null,
  doc: DocumentDetail,
  action: WorkflowCommand['action'],
): boolean {
  if (!user || doc.incoming) return false
  const mock = doc.version !== undefined
  if (mock && !canViewDocument(user, doc)) return false
  if (
    doc.direction === 'INCOMING' &&
    action !== 'reject' &&
    action !== 'recall'
  )
    return false
  const owner = String(doc.createdBy) === user.id
  if (action === 'submit') return owner
  const admin = user.roles.includes('ADMIN')
  const issuingDepartment =
    user.roles.includes('MANAGER') &&
    user.departmentId === String(doc.departmentId)
  if (action === 'publish' || action === 'recall')
    return admin || issuingDepartment
  if (action === 'approve' && owner) return false
  if (action === 'reject' && isApprovedUnpublished(doc))
    return admin || issuingDepartment
  return admin || holdsManagerTurn(user, doc)
}

export function holdsManagerTurn(
  user: User,
  doc: Pick<
    DocumentDetail,
    'departmentId' | 'reviewerId' | 'reviewerDepartmentId' | 'approvalStep'
  >,
) {
  if (!user.roles.includes('MANAGER')) return false
  if (
    doc.approvalStep == null &&
    user.departmentId !== String(doc.departmentId)
  )
    return false
  return doc.reviewerDepartmentId != null
    ? user.departmentId === String(doc.reviewerDepartmentId)
    : doc.reviewerId != null && user.id === String(doc.reviewerId)
}

export function canRunWorkflowAction(
  user: User | null,
  doc: DocumentDetail,
  action: WorkflowCommand['action'],
): boolean {
  if (!hasWorkflowAuthority(user, doc, action)) return false
  if (action === 'reject' && isApprovedUnpublished(doc)) return true
  if (
    doc.status !== 'PENDING_PUBLICATION' ||
    action === 'submit' ||
    action === 'recall'
  )
    return doc.status === workflowSourceStatus[action]
  const awaiting = doc.reviewerId != null || doc.reviewerDepartmentId != null
  return action === 'publish' ? !awaiting : awaiting
}

const activeOutgoingStatuses = new Set([
  'DRAFT',
  'PENDING_APPROVAL',
  'PENDING_PUBLICATION',
  'READY_TO_PUBLISH',
  'PUBLISHED',
])

type OutgoingScope = Pick<
  DocumentSummary,
  'direction' | 'departmentId' | 'createdBy' | 'status'
>

export function canManageOutgoingRecipients(
  user: User | null,
  doc: OutgoingScope,
): boolean {
  return (
    doc.direction === 'OUTGOING' &&
    activeOutgoingStatuses.has(doc.status) &&
    Boolean(
      user &&
      (user.roles.includes('ADMIN') ||
        (user.roles.includes('MANAGER') &&
          String(doc.departmentId) === user.departmentId) ||
        (user.roles.includes('EMPLOYEE') && String(doc.createdBy) === user.id)),
    )
  )
}

export function canMarkRecipientSent(
  user: User | null,
  doc: OutgoingScope,
): boolean {
  return doc.status === 'PUBLISHED' && canManageOutgoingRecipients(user, doc)
}

export const canManageReplyLinks = canManageOutgoingRecipients
