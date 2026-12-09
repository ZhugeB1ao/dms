import { expect, it } from 'vitest'
import {
  canViewDocument,
  canEditDraft,
  canDeleteDraft,
} from '@/features/documents/permissions.ts'
import type { User } from '@/shared/types/domain.ts'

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
