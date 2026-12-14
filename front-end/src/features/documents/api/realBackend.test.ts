// Dữ liệu ở đây đúng hình dạng document-service trả về (không phải mock FE).
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import {
  canRunWorkflowAction,
  isRecipientReader,
} from '@/features/documents/permissions.ts'
import type { User } from '@/shared/types/domain.ts'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => server.resetHandlers())

const raw = {
  id: 9,
  direction: 'OUTGOING',
  docNumber: null,
  docTypeId: 1,
  summary: 'Official letter',
  urgencyId: 4,
  confidentialityId: 7,
  departmentId: 2,
  ownerId: 5,
  dossierId: null,
  status: 'PENDING_PUBLICATION',
  currentApproverId: 30,
  currentApproverDepartmentId: null,
  approvalStep: null,
  sender: null,
  receivedDate: null,
  createdAt: '2026-12-14T10:00:00Z',
  incoming: null,
}

const rawIncoming = {
  ...raw,
  id: 12,
  direction: 'INCOMING',
  status: 'ASSIGNED',
  currentApproverId: null,
  sender: 'City Office',
  receivedDate: '2026-12-10',
  incoming: {
    originalNumber: '45/UB',
    sendingOrganizationId: 3,
    dueAt: '2026-12-20T10:00:00Z',
    registeredBy: 30,
    assigneeId: 5,
    assignedBy: 30,
    instructions: 'Reply',
    result: null,
    overdue: false,
  },
}

function lookups() {
  server.use(
    http.get('/api/categories/active', () =>
      HttpResponse.json([
        { id: 1, name: 'Letter', type: 'DOC_TYPE', isActive: true },
      ]),
    ),
    http.get('/api/departments/active', () =>
      HttpResponse.json([{ id: 2, name: 'Admin office', isActive: true }]),
    ),
    http.get('/api/documents/:id/participants', () =>
      HttpResponse.json([
        { id: 5, name: 'clerk' },
        { id: 30, name: 'head' },
      ]),
    ),
  )
}

it('derives the approval step of a pending document and names the people', async () => {
  lookups()
  server.use(http.get('/api/documents/9', () => HttpResponse.json(raw)))
  await expect(documentsApi.get(9)).resolves.toMatchObject({
    status: 'PENDING_APPROVAL',
    reviewerId: 30,
    reviewerName: 'head',
    createdBy: 5,
    createdByName: 'clerk',
  })
  server.use(
    http.get('/api/documents/9', () =>
      HttpResponse.json({ ...raw, currentApproverId: null }),
    ),
  )
  await expect(documentsApi.get(9)).resolves.toMatchObject({
    status: 'READY_TO_PUBLISH',
  })
})

it('adapts incoming processing for detail, my tasks and task actions', async () => {
  lookups()
  server.use(
    http.get('/api/documents/12', () => HttpResponse.json(rawIncoming)),
    http.get('/api/documents/incoming/my-tasks', () =>
      HttpResponse.json({
        content: [rawIncoming],
        totalElements: 1,
        totalPages: 1,
        page: 0,
        size: 10,
      }),
    ),
    http.post('/api/documents/12/incoming/transition', () =>
      HttpResponse.json({ ...rawIncoming, status: 'PROCESSING' }),
    ),
  )
  const assignment = {
    employeeId: 5,
    employeeName: 'clerk',
    assignedBy: 'head',
    instructions: 'Reply',
  }
  const detail = await documentsApi.get(12)
  expect(detail.incoming).toMatchObject({
    receivedDate: '2026-12-10',
    registeredBy: 'head',
    assignment,
  })
  expect(detail.lookups.issuingOrganization.name).toBe('City Office')
  const tasks = await incomingDocumentsApi.listMyTasks({ page: 0, size: 10 })
  expect(tasks.content[0].incoming?.assignment).toEqual(assignment)
  const accepted = await incomingDocumentsApi.transition(12, {
    action: 'accept',
    version: 1,
  })
  expect(accepted).toMatchObject({
    status: 'PROCESSING',
    lookups: { department: { name: 'Admin office' } },
  })
})

it('reads the backend status history', async () => {
  lookups()
  const entry = (
    id: number,
    action: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    action,
    fromStatus: 'PENDING_PUBLICATION',
    toStatus: 'DRAFT',
    actorId: 30,
    comment: null,
    docNumberSnapshot: null,
    createdAt: '2026-12-14T10:00:00Z',
    ...extra,
  })
  server.use(
    http.get('/api/documents/9/history', () =>
      HttpResponse.json([
        entry(1, 'REJECT', { comment: 'Wrong recipient' }),
        entry(2, 'PUBLISH', { docNumberSnapshot: '1/2026/CV' }),
        entry(3, 'REVOKE', { comment: 'Outdated' }),
        entry(4, 'ASSIGN', { comment: 'Reply', assigneeId: 5 }),
      ]),
    ),
  )
  await expect(documentsApi.history(9)).resolves.toMatchObject([
    { action: 'reject', note: 'Wrong recipient', actorName: 'head' },
    { action: 'publish', note: '1/2026/CV' },
    { action: 'recall', note: 'Outdated' },
    { incomingAction: 'assign', action: undefined, assigneeName: 'clerk' },
  ])
})

it('lists pending approvals with the backend filter name', async () => {
  lookups()
  let query = new URLSearchParams()
  server.use(
    http.get('/api/documents/pending-approvals', ({ request }) => {
      query = new URL(request.url).searchParams
      return HttpResponse.json({
        content: [
          {
            ...raw,
            submittedByName: 'clerk',
            submittedAt: '2026-12-14T11:00:00Z',
          },
        ],
        page: 0,
        size: 10,
        totalElements: 1,
        totalPages: 1,
        pendingCount: 1,
      })
    }),
  )
  const pending = await documentWorkflowApi.pending({
    page: 0,
    size: 10,
    documentTypeId: 1,
  })
  expect(query.get('docTypeId')).toBe('1')
  expect(pending.content[0]).toMatchObject({
    status: 'PENDING_APPROVAL',
    departmentName: 'Admin office',
    submittedByName: 'clerk',
  })
})

it('calls the real workflow endpoints', async () => {
  lookups()
  const calls: [string, unknown][] = []
  server.use(
    http.post('/api/documents/9/:action', async ({ request, params }) => {
      calls.push([String(params.action), await request.json()])
      return HttpResponse.json(raw)
    }),
  )
  await documentWorkflowApi.transition(9, {
    action: 'submit',
    reviewerId: 30,
    version: 1,
  })
  await documentWorkflowApi.transition(9, { action: 'approve', version: 1 })
  await documentWorkflowApi.transition(9, {
    action: 'recall',
    reason: 'Outdated',
    version: 1,
  })
  expect(calls).toMatchObject([
    ['submit', { approverId: 30 }],
    ['approve', {}],
    ['revoke', { reason: 'Outdated' }],
  ])
})

it('offers only the actions the backend would accept', async () => {
  lookups()
  server.use(http.get('/api/documents/9', () => HttpResponse.json(raw)))
  const waiting = await documentsApi.get(9)
  const approved = { ...waiting, status: 'READY_TO_PUBLISH' }
  const flow = {
    ...waiting,
    reviewerId: undefined,
    reviewerDepartmentId: 8,
    approvalStep: 2,
  }
  const user = (
    id: string,
    role: User['roles'][number],
    departmentId: string,
  ): User => ({ id, roles: [role], departmentId })
  const reviewer = user('30', 'MANAGER', '2')
  const admin = user('1', 'ADMIN', '9')

  expect(canRunWorkflowAction(reviewer, waiting, 'approve')).toBe(true)
  expect(canRunWorkflowAction(admin, waiting, 'approve')).toBe(true)
  expect(
    canRunWorkflowAction(user('31', 'MANAGER', '2'), waiting, 'approve'),
  ).toBe(false)
  // cấp duyệt thuộc đơn vị khác: Manager đơn vị đó duyệt được
  expect(
    canRunWorkflowAction(user('40', 'MANAGER', '8'), flow, 'approve'),
  ).toBe(true)
  expect(canRunWorkflowAction(admin, approved, 'publish')).toBe(true)
  expect(canRunWorkflowAction(reviewer, approved, 'publish')).toBe(true)
  expect(
    canRunWorkflowAction(user('40', 'MANAGER', '8'), approved, 'publish'),
  ).toBe(false)
  // approved, not yet published: department authority may send it back
  expect(canRunWorkflowAction(reviewer, approved, 'reject')).toBe(true)
  const outsider = user('40', 'MANAGER', '8')
  expect(canRunWorkflowAction(outsider, approved, 'reject')).toBe(false)
  const published = { ...waiting, status: 'PUBLISHED' }
  expect(isRecipientReader(outsider, published)).toBe(true)
  expect(isRecipientReader(reviewer, published)).toBe(false)
  expect(canRunWorkflowAction(outsider, published, 'recall')).toBe(false)
  const own = user('5', 'ADMIN', '2')
  expect(canRunWorkflowAction(own, waiting, 'approve')).toBe(false)
  expect(canRunWorkflowAction(own, waiting, 'reject')).toBe(true)
})
