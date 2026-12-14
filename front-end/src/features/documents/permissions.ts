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
  approve: 'PENDING_PUBLICATION',
  reject: 'PENDING_PUBLICATION',
  publish: 'PENDING_PUBLICATION',
  revoke: 'PUBLISHED',
}

/** Still waiting for an approver; without one a PENDING_PUBLICATION document is approved. */
export function isAwaitingApproval(
  doc: Pick<
    DocumentSummary,
    'status' | 'currentApproverId' | 'currentApproverDepartmentId'
  >,
): boolean {
  return (
    doc.status === 'PENDING_PUBLICATION' &&
    (doc.currentApproverId != null || doc.currentApproverDepartmentId != null)
  )
}

// Mirrors WorkflowService in document-service.
export function hasWorkflowAuthority(
  user: User | null,
  doc: DocumentDetail,
  action: WorkflowCommand['action'],
): boolean {
  if (!user || doc.direction === 'INCOMING') return false
  const owner = String(doc.createdBy) === user.id
  if (action === 'submit') return owner
  const admin = user.roles.includes('ADMIN')
  const manager = user.roles.includes('MANAGER')
  const departmentAuthority =
    admin || (manager && String(doc.departmentId) === user.departmentId)
  if (
    action === 'publish' ||
    action === 'revoke' ||
    (action === 'reject' && !isAwaitingApproval(doc))
  )
    return departmentAuthority
  const holdsTurn =
    manager &&
    (doc.currentApproverDepartmentId != null
      ? String(doc.currentApproverDepartmentId) === user.departmentId
      : String(doc.currentApproverId) === user.id)
  return (admin || holdsTurn) && (action === 'reject' || !owner)
}

export function canRunWorkflowAction(
  user: User | null,
  doc: DocumentDetail,
  action: WorkflowCommand['action'],
): boolean {
  return (
    doc.status === workflowSourceStatus[action] &&
    (action !== 'approve' || isAwaitingApproval(doc)) &&
    (action !== 'publish' || !isAwaitingApproval(doc)) &&
    hasWorkflowAuthority(user, doc, action)
  )
}

const activeOutgoingStatuses = new Set([
  'DRAFT',
  'PENDING_PUBLICATION',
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
