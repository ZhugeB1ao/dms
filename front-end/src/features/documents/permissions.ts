import type { User } from '@/shared/types/domain.ts'
import type {
  DocumentDetail,
  DocumentSummary,
  IncomingCommand,
  WorkflowCommand,
} from '@/features/documents/types.ts'

type DocumentScope = Pick<
  DocumentSummary,
  'departmentId' | 'createdBy' | 'assigneeIds' | 'status' | 'incoming'
>
export function canViewDocument(
  user: User | null,
  doc: DocumentScope,
): boolean {
  if (!user) return false
  return (
    user.roles.includes('ADMIN') ||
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
  if (!user || !canViewDocument(user, doc)) return false
  if (action === 'submit') return String(doc.createdBy) === user.id
  if (action === 'publish') return doc.canPublish === true
  if (
    !canUseApprovalInbox(user) ||
    String(doc.departmentId) !== user.departmentId
  )
    return false
  return action === 'recall' || String(doc.reviewerId) === user.id
}

export function canRunWorkflowAction(
  user: User | null,
  doc: DocumentDetail,
  action: WorkflowCommand['action'],
): boolean {
  return (
    doc.status === workflowSourceStatus[action] &&
    hasWorkflowAuthority(user, doc, action)
  )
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
