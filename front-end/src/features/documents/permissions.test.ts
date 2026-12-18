import { env } from '@/config/env.ts'
import { documentStore } from '@/mocks/documents.ts'
import { expect, it } from 'vitest'
import {
  canRunWorkflowAction,
  canViewDocument,
  canEditDraft,
  canDeleteDraft,
  canManageOutgoingRecipients,
  canMarkRecipientSent,
  canManageReplyLinks,
} from '@/features/documents/permissions.ts'
import type { User } from '@/shared/types/domain.ts'
import { enableMockDocumentContract } from '@/test/mockDocumentContract.ts'

enableMockDocumentContract()

const doc = { departmentId: 2, createdBy: 3, assigneeIds: [4], status: 'DRAFT' }
it.each([
  ['ADMIN', '9', '9', true, true],
  ['MANAGER', '2', '2', true, true],
  ['MANAGER', '2', '9', false, false],
  ['EMPLOYEE', '3', '2', true, true],
  ['EMPLOYEE', '4', '2', true, false],
  ['EMPLOYEE', '8', '2', false, false],
] as const)('checks %s %s scope', (role, id, departmentId, view, edit) => {
  const user: User = { id, departmentId, roles: [role] }
  expect(canViewDocument(user, doc)).toBe(view)
  expect(canEditDraft(user, doc)).toBe(edit)
  expect(canDeleteDraft(user, doc)).toBe(edit)
  for (const status of ['READY_TO_PUBLISH', 'PUBLISHED', 'UNKNOWN']) {
    expect(canEditDraft(user, { ...doc, status })).toBe(false)
  }
})
it('denies missing users and unknown roles', () => {
  expect(canViewDocument(null, doc)).toBe(false)
  expect(canEditDraft({ id: '3', roles: [] }, doc)).toBe(false)
})
it('only lets an employee read a registered incoming document when assigned', () => {
  const employee: User = { id: '3', departmentId: '2', roles: ['EMPLOYEE'] }
  const incoming = {
    originalNumber: '45/BE',
    receivedDate: '2026-11-30',
    dueAt: '2026-12-04T10:00:00Z',
    registeredBy: 'former-manager',
  }
  expect(canViewDocument(employee, { ...doc, incoming, status: 'NEW' })).toBe(
    false,
  )
  const wasMock = env.mockEnabled
  try {
    env.mockEnabled = false
    expect(canViewDocument({ id: '9', roles: ['ADMIN'] }, doc)).toBe(false)
  } finally {
    env.mockEnabled = wasMock
  }
  const assignment = {
    employeeId: 3,
    employeeName: 'employee',
    assignedBy: 'manager',
    instructions: 'Review',
  }
  expect(
    canViewDocument(employee, {
      ...doc,
      incoming: { ...incoming, assignment },
      status: 'ASSIGNED',
      assigneeIds: [3],
    }),
  ).toBe(true)
})
it('does not combine Manager authority with Employee assignee scope', () => {
  const user: User = {
    id: '4',
    departmentId: '9',
    roles: ['MANAGER', 'EMPLOYEE'],
  }
  expect(canViewDocument(user, doc)).toBe(true)
  expect(canEditDraft(user, doc)).toBe(false)
  expect(canDeleteDraft(user, doc)).toBe(false)
})

const outgoingDoc = {
  direction: 'OUTGOING' as const,
  departmentId: 2,
  createdBy: 3,
  status: 'DRAFT',
}

it.each([
  ['ADMIN', '9', '9', true],
  ['MANAGER', '2', '2', true],
  ['MANAGER', '2', '9', false],
  ['EMPLOYEE', '3', '2', true],
  ['EMPLOYEE', '4', '2', false],
  ['EMPLOYEE', '8', '2', false],
] as const)(
  'checks outgoing recipient and reply link permissions for %s %s',
  (role, id, departmentId, allowed) => {
    const user: User = { id, departmentId, roles: [role] }
    for (const status of [
      'DRAFT',
      'PENDING_APPROVAL',
      'PENDING_PUBLICATION',
      'READY_TO_PUBLISH',
      'PUBLISHED',
    ]) {
      const target = { ...outgoingDoc, status }
      expect(canManageOutgoingRecipients(user, target)).toBe(allowed)
      expect(canManageReplyLinks(user, target)).toBe(allowed)
      expect(canMarkRecipientSent(user, target)).toBe(
        allowed && status === 'PUBLISHED',
      )
    }
    for (const status of ['RECALLED', 'REJECTED', 'FUTURE_STATUS']) {
      const closed = { ...outgoingDoc, status }
      expect(canManageOutgoingRecipients(user, closed)).toBe(false)
      expect(canManageReplyLinks(user, closed)).toBe(false)
      expect(canMarkRecipientSent(user, closed)).toBe(false)
    }
    for (const direction of ['INCOMING', 'INTERNAL'] as const) {
      const wrongDir = { ...outgoingDoc, direction, status: 'PUBLISHED' }
      expect(canManageOutgoingRecipients(user, wrongDir)).toBe(false)
      expect(canManageReplyLinks(user, wrongDir)).toBe(false)
      expect(canMarkRecipientSent(user, wrongDir)).toBe(false)
    }
  },
)

it('denies outgoing mutations for null or roleless users', () => {
  const published = { ...outgoingDoc, status: 'PUBLISHED' }
  expect(canManageOutgoingRecipients(null, published)).toBe(false)
  expect(canMarkRecipientSent(null, published)).toBe(false)
  expect(canManageReplyLinks({ id: '3', roles: [] }, published)).toBe(false)
})
it.each([1, undefined])(
  'separates recall, admin intervention and incoming restrictions with version %s',
  (version) => {
    const admin: User = { id: '1', roles: ['ADMIN'], departmentId: '9' }
    const manager: User = { id: '2', roles: ['MANAGER'], departmentId: '1' }
    const other: User = { ...manager, id: '11', departmentId: '2' }
    const target = {
      ...documentStore.documents[30],
      version,
      createdBy: 1,
      approvalStep: 1,
      reviewerId: 11,
      status: version ? 'PENDING_APPROVAL' : 'PENDING_PUBLICATION',
    }
    expect(canRunWorkflowAction(admin, target, 'approve')).toBe(false)
    expect(canRunWorkflowAction(admin, target, 'reject')).toBe(true)
    expect(canRunWorkflowAction(other, target, 'approve')).toBe(true)
    expect(canRunWorkflowAction(manager, target, 'approve')).toBe(false)
    const legacy = { ...target, direction: 'INCOMING' as const }
    expect(canRunWorkflowAction(other, legacy, 'approve')).toBe(false)
    expect(canRunWorkflowAction(other, legacy, 'reject')).toBe(true)
    const published = { ...legacy, status: 'PUBLISHED' }
    expect(canRunWorkflowAction(admin, published, 'recall')).toBe(true)
    expect(canRunWorkflowAction(manager, published, 'recall')).toBe(true)
    expect(canRunWorkflowAction(other, published, 'recall')).toBe(false)
    expect(
      canRunWorkflowAction(admin, { ...legacy, status: 'DRAFT' }, 'submit'),
    ).toBe(false)
  },
)

it.each([1, undefined])(
  'uses the issuing department for publication with version %s',
  (version) => {
    const ready = {
      ...documentStore.documents[30],
      version,
      departmentId: 1,
      status: 'READY_TO_PUBLISH',
    }
    const manager: User = { id: '11', departmentId: '1', roles: ['MANAGER'] }
    expect(canRunWorkflowAction(manager, ready, 'publish')).toBe(true)
    expect(
      canRunWorkflowAction({ ...manager, departmentId: '2' }, ready, 'publish'),
    ).toBe(false)
    expect(
      canRunWorkflowAction({ id: '1', roles: ['ADMIN'] }, ready, 'publish'),
    ).toBe(true)
  },
)
