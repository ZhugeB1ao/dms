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
>
export function canViewDocument(
  user: User | null,
  doc: DocumentScope,
): boolean {
  if (!user) return false
  return (
    user.roles.includes('ADMIN') ||
    (doc.status === 'PENDING_APPROVAL' &&
      doc.approvalStep != null &&
      holdsManagerTurn(user, doc)) ||
    (user.roles.includes('MANAGER') &&
      String(doc.departmentId) === user.departmentId) ||
    (user.roles.includes('EMPLOYEE') &&
      (doc.incoming
        ? String(doc.incoming.assignment?.employeeId) === user.id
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

export function canRegisterIncoming(user: User | null): boolean {
  return Boolean(user?.roles.includes('MANAGER') && user.departmentId)
}

export function hasIncomingAuthority(
  user: User | null,
  doc: DocumentSummary,
  action: IncomingCommand['action'],
): boolean {
  if (!user || doc.direction !== 'INCOMING' || !doc.incoming) return false
  if (action === 'assign')
    return (
      canRegisterIncoming(user) &&
      String(doc.departmentId) === user.departmentId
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
  return (
    doc.status === incomingSourceStatus[action] &&
    hasIncomingAuthority(user, doc, action)
  )
}

export function canUseApprovalInbox(user: User | null): boolean {
  return user?.roles.includes('MANAGER') ?? false
}

export const workflowSourceStatus: Record<WorkflowCommand['action'], string> = {
  submit: 'DRAFT',
  approve: 'PENDING_APPROVAL',
  reject: 'PENDING_APPROVAL',
  publish: 'READY_TO_PUBLISH',
  recall: 'PUBLISHED',
}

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
  if (action === 'recall') return admin || issuingDepartment
  if (action === 'publish')
    return mock ? doc.canPublish === true : admin || issuingDepartment
  if (action === 'approve' && owner) return false
  // The original single-reviewer mock has no administrator override.
  return (
    holdsManagerTurn(user, doc) ||
    (admin && (!mock || doc.approvalStep != null))
  )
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
  if (doc.version !== undefined || action === 'submit' || action === 'recall')
    return doc.status === workflowSourceStatus[action]
  if (doc.status !== 'PENDING_PUBLICATION') return false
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
