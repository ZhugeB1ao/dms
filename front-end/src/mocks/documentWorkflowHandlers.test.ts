import { documentStore } from './documents.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { enableMockDocumentContract } from '@/test/mockDocumentContract.ts'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { api, authHttp, session } from '@/shared/api/http.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'

const server = setupServer(...handlers)
enableMockDocumentContract()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  resetMock()
  session.clear()
})

async function login(username: string) {
  const { data } = await authHttp.post('/auth/login', {
    username,
    password: 'Demo12345!',
  })
  session.set(data.accessToken, data.refreshToken)
}

const inbox = '/documents/pending-approvals'
const transition = '/documents/31/workflow/transition'

it('keeps approval assignment, filters, versions and publication consistent', async () => {
  await login('employee')
  const reviewers = await api.get('/documents/31/workflow/reviewers')
  expect(reviewers.data).toEqual([{ id: 2, name: 'manager' }])
  await expect(api.get(inbox)).rejects.toMatchObject({
    response: { status: 403 },
  })
  const submitted = await api.post(transition, {
    action: 'submit',
    reviewerId: 2,
    version: 1,
  })
  expect(submitted.data).toMatchObject({
    status: 'PENDING_APPROVAL',
    version: 2,
  })
  await expect(documentsApi.remove(31, 2)).rejects.toMatchObject({
    response: { status: 409 },
  })

  await login('manager')
  const { data: queue } = await api.get(inbox, {
    params: { direction: 'INCOMING' },
  })
  expect(queue).toMatchObject({
    content: [],
    totalElements: 0,
    pendingCount: 1,
  })
  expect((await api.get(inbox)).data.content).toMatchObject([{ id: 31 }])
  const { data: approved } = await api.post(transition, {
    action: 'approve',
    version: 2,
  })
  expect(approved.status).toBe('READY_TO_PUBLISH')
  expect((await api.get(inbox)).data.pendingCount).toBe(0)

  const writes = await Promise.allSettled([
    api.post(transition, { action: 'publish', version: 3 }),
    api.post(transition, { action: 'publish', version: 3 }),
  ])
  expect(writes.filter((write) => write.status === 'fulfilled')).toHaveLength(1)
  expect(writes.find((write) => write.status === 'rejected')).toMatchObject({
    reason: { response: { status: 409 } },
  })
  const published = await documentsApi.get(31)
  expect(published.documentNumber).toMatch(/\S/)
  await api.post(transition, {
    action: 'recall',
    reason: ' Correct number ',
    version: 4,
  })
  const recalled = await documentsApi.get(31)
  expect(recalled).toMatchObject({ status: 'DRAFT', revoked: true })
  expect(recalled.documentNumber).toBeUndefined()
  expect(recalled.issueDate).toBeUndefined()
  const history = await documentsApi.history(31)
  expect(history.map((entry) => entry.action)).toEqual([
    undefined,
    'submit',
    'approve',
    'publish',
    'recall',
  ])
  expect(history.at(-1)).toMatchObject({
    note: 'Correct number',
    docNumberSnapshot: published.documentNumber,
  })
})

it('enforces reviewer assignment and requires a rejection reason', async () => {
  await login('employee')
  await api.post(transition, { action: 'submit', reviewerId: 2, version: 1 })
  await login('admin')
  await expect(
    api.post(transition, { action: 'approve', version: 2 }),
  ).rejects.toMatchObject({
    response: { status: 403 },
  })
  await login('manager')
  await expect(
    api.post(transition, { action: 'reject', reason: '  ', version: 2 }),
  ).rejects.toMatchObject({
    response: {
      status: 422,
      data: { fieldErrors: { reason: expect.any(String) } },
    },
  })
  expect((await documentsApi.get(31)).version).toBe(2)
  await api.post(transition, {
    action: 'reject',
    reason: ' Wrong recipient ',
    version: 2,
  })
  expect((await documentsApi.get(31)).status).toBe('REJECTED')
  expect((await documentsApi.history(31)).at(-1)?.note).toBe('Wrong recipient')
})

it('lets another manager in the department read but keeps decisions and inbox private to the reviewer', async () => {
  await login('employee')
  await api.post(transition, { action: 'submit', reviewerId: 2, version: 1 })
  await login('admin')
  await api.put('/accounts/11', {
    email: 'staff07@demo.test',
    departmentId: 1,
    role: 'MANAGER',
    position: null,
  })
  await login('staff07')
  expect(await documentsApi.get(31)).toMatchObject({
    status: 'PENDING_APPROVAL',
  })
  expect((await api.get(inbox)).data).toMatchObject({
    content: [],
    pendingCount: 0,
  })
  await expect(
    api.post(transition, { action: 'approve', version: 2 }),
  ).rejects.toMatchObject({
    response: { status: 403 },
  })
  await expect(
    api.post(transition, {
      action: 'reject',
      reason: 'Wrong recipient',
      version: 2,
    }),
  ).rejects.toMatchObject({
    response: { status: 403 },
  })
  expect((await documentsApi.get(31)).version).toBe(2)
})
const flow = '/documents/approval-flows/1'
const submit = (version = 1) =>
  api.post(transition, { action: 'submit', version })
const approve = (version: number) =>
  api.post(transition, { action: 'approve', version })
const count = async () => (await api.get(inbox)).data.pendingCount

it('freezes levels and publishes exactly once after three approvals', async () => {
  await login('admin')
  await api.put(flow, {
    levels: [{ departmentId: 1 }, { userId: 11 }, { userId: 1 }],
  })
  await login('employee')
  const { data: start } = await submit()
  expect(start).toMatchObject({
    approvalStep: 1,
    reviewerDepartmentId: 1,
    version: 2,
  })
  await login('admin')
  await api.delete(flow)
  await login('staff07')
  expect(await count()).toBe(0)
  await login('manager')
  expect(await count()).toBe(1)
  const { data: middle } = await approve(2)
  expect(middle.reviewerId).toBe(11)
  expect(middle.reviewerDepartmentId).toBeUndefined()
  expect(await count()).toBe(0)
  await expect(approve(3)).rejects.toMatchObject({ response: { status: 403 } })
  await login('staff07')
  expect(await count()).toBe(1)
  expect((await documentsApi.get(31)).approvalStep).toBe(2)
  const { data: last } = await approve(3)
  expect(last.reviewerId).toBe(1)
  expect(await count()).toBe(0)
  await login('admin')
  await expect(api.get(inbox)).rejects.toMatchObject({
    response: { status: 403 },
  })
  const { data: published } = await approve(4)
  expect(
    [start, middle, last, published].map((row) => row.approvalStep),
  ).toEqual([1, 2, 3, undefined])
  expect(published).toMatchObject({
    status: 'PUBLISHED',
    version: 5,
    revoked: false,
  })
  expect(published.documentNumber).toMatch(/\/DEC$/)
  expect(published.issueDate).toBeTruthy()
  expect(published.reviewerId).toBeUndefined()
  await expect(approve(4)).rejects.toMatchObject({ response: { status: 409 } })
  expect((await documentsApi.history(31)).map((e) => e.action)).toEqual([
    undefined,
    'submit',
    'approve',
    'approve',
    'approve',
    'publish',
  ])
})

it('returns a rejected draft to the owner and uses new levels on resubmit and recall', async () => {
  await login('admin')
  await api.put(flow, { levels: [{ departmentId: 1 }, { userId: 11 }] })
  await login('employee')
  await submit()
  await login('manager')
  await approve(2)
  await login('staff07')
  const { data: rejected } = await api.post(transition, {
    action: 'reject',
    version: 3,
    reason: 'Revise',
  })
  expect(rejected.status).toBe('DRAFT')
  expect(rejected.approvalStep).toBeUndefined()
  await login('admin')
  await api.put(flow, { levels: [{ userId: 2 }] })
  await login('employee')
  expect((await submit(4)).data.approvalStep).toBe(1)
  await login('manager')
  const { data: published } = await approve(5)
  expect(published.status).toBe('PUBLISHED')
  await login('admin')
  const { data: revoked } = await api.post(transition, {
    action: 'recall',
    version: 6,
    reason: 'Withdraw',
  })
  expect(revoked).toMatchObject({ status: 'DRAFT', revoked: true })
  expect(revoked.documentNumber).toBeUndefined()
  await login('employee')
  await submit(7)
  await login('manager')
  const { data: again } = await approve(8)
  expect(again.documentNumber).not.toBe(published.documentNumber)
  expect(again.revoked).toBe(false)
  expect(
    (await documentsApi.history(31)).find((e) => e.action === 'recall'),
  ).toMatchObject({
    docNumberSnapshot: published.documentNumber,
    note: 'Withdraw',
  })
})

it('rechecks later levels on submit and allows an admin to resolve a blocked turn', async () => {
  await login('admin')
  await api.put(flow, { levels: [{ userId: 2 }, { userId: 11 }] })
  await api.patch('/accounts/11/status', { active: false })
  await login('employee')
  await expect(submit()).rejects.toMatchObject({ response: { status: 400 } })
  expect(await documentsApi.get(31)).toMatchObject({
    version: 1,
    status: 'DRAFT',
  })
  expect(await documentsApi.history(31)).toHaveLength(1)
  await login('admin')
  await api.patch('/accounts/11/status', { active: true })
  await login('employee')
  await submit()
  await login('manager')
  await approve(2)
  await login('admin')
  await api.patch('/accounts/11/status', { active: false })
  expect((await approve(3)).data.status).toBe('PUBLISHED')
})

it('requires someone other than the owner at every level, even for a department', async () => {
  const draft = documentStore.documents[30]
  draft.createdBy = 2
  await login('admin')
  await api.put(flow, { levels: [{ userId: 2 }] })
  await login('manager')
  await expect(submit()).rejects.toMatchObject({ response: { status: 400 } })
  await login('admin')
  await api.put(flow, { levels: [{ departmentId: 1 }] })
  await login('manager')
  await expect(submit()).rejects.toMatchObject({ response: { status: 400 } })
  await login('admin')
  await api.put('/accounts/11', {
    email: 'staff07@demo.test',
    role: 'MANAGER',
    departmentId: 1,
    position: null,
  })
  await login('manager')
  await submit()
  expect(await count()).toBe(0)
  await expect(approve(2)).rejects.toMatchObject({ response: { status: 403 } })
  await login('staff07')
  expect(await count()).toBe(1)
  expect((await approve(2)).data.status).toBe('PUBLISHED')
})

it('excludes legacy incoming documents and blocks submit, approve and publish', async () => {
  const doc = documentStore.documents[30]
  doc.direction = 'INCOMING'
  await login('employee')
  await expect(submit()).rejects.toMatchObject({ response: { status: 409 } })
  await login('manager')
  Object.assign(doc, { status: 'PENDING_APPROVAL', reviewerId: 2 })
  expect(await count()).toBe(0)
  await expect(approve(1)).rejects.toMatchObject({ response: { status: 409 } })
  doc.status = 'READY_TO_PUBLISH'
  await expect(
    api.post(transition, { action: 'publish', version: 1 }),
  ).rejects.toMatchObject({ response: { status: 409 } })
})

it('does not advance twice for concurrent decisions and leaves an inactive final type pending', async () => {
  await login('admin')
  await api.put(flow, { levels: [{ userId: 2 }, { userId: 2 }] })
  await login('employee')
  await submit()
  await login('manager')
  const results = await Promise.allSettled([approve(2), approve(2)])
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { response: { status: 409 } },
  })
  await login('admin')
  await api.patch('/categories/1/deactivate')
  await expect(approve(3)).rejects.toMatchObject({ response: { status: 409 } })
  expect(await documentsApi.get(31)).toMatchObject({
    approvalStep: 2,
    status: 'PENDING_APPROVAL',
    version: 3,
  })
  expect(await documentsApi.history(31)).toHaveLength(3)
  expect(documentStore.nextDocumentNumber).toBe(1)
})
