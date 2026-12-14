import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { api, authHttp, session } from '@/shared/api/http.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'

const server = setupServer(...handlers)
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

const inbox = () =>
  documentWorkflowApi
    .pending({ page: 0, size: 10 })
    .then((page) => page.content)
const step = (path: string, body?: object) =>
  api.post(`/documents/31/${path}`, body)
const rejected = (status: number) => ({ response: { status } })

it('runs submit, approve, publish and revoke on the document-service routes', async () => {
  await login('employee')
  expect(await documentWorkflowApi.reviewers(31)).toEqual([
    { id: 2, name: 'manager' },
  ])
  await documentWorkflowApi.transition(31, {
    action: 'submit',
    reviewerId: 2,
  })
  expect(await documentsApi.get(31)).toMatchObject({
    status: 'PENDING_PUBLICATION',
    currentApproverId: 2,
  })
  await expect(documentsApi.remove(31, 2)).rejects.toMatchObject(rejected(409))
  await expect(inbox()).rejects.toMatchObject(rejected(403))

  await login('manager')
  expect(
    await documentWorkflowApi.pending({
      page: 0,
      size: 10,
      direction: 'INCOMING',
    }),
  ).toMatchObject({ content: [], totalElements: 0, pendingCount: 1 })
  expect(await inbox()).toMatchObject([{ id: 31, submittedByName: 'employee' }])
  await expect(step('publish')).rejects.toMatchObject(rejected(409))
  await step('approve', {})
  expect(await inbox()).toEqual([])

  await step('publish')
  const published = await documentsApi.get(31)
  expect(published.documentNumber).toMatch(/\S/)
  await expect(step('publish')).rejects.toMatchObject(rejected(409))

  await step('revoke', { reason: ' Correct number ' })
  const revoked = await documentsApi.get(31)
  expect(revoked.status).toBe('DRAFT')
  expect(revoked.documentNumber).toBeUndefined()
  const history = await documentsApi.history(31)
  expect(history.map((entry) => entry.action)).toEqual([
    undefined,
    'submit',
    'approve',
    'publish',
    'revoke',
  ])
  expect(history.at(-1)?.note).toBe('Correct number')
})

it('requires a rejection reason and returns the document to draft', async () => {
  await login('employee')
  await step('submit', { approverId: 2 })
  await expect(step('approve', {})).rejects.toMatchObject(rejected(403))

  await login('manager')
  await expect(step('reject', { reason: '  ' })).rejects.toMatchObject({
    response: {
      status: 400,
      data: { fieldErrors: { reason: expect.any(String) } },
    },
  })
  await step('reject', { reason: ' Wrong recipient ' })
  expect((await documentsApi.get(31)).status).toBe('DRAFT')
  expect((await documentsApi.history(31)).at(-1)?.note).toBe('Wrong recipient')
})

it('keeps the turn with the chosen reviewer, not every manager of the department', async () => {
  await login('employee')
  await step('submit', { approverId: 2 })
  await login('admin')
  await api.put('/accounts/11', {
    email: 'staff07@demo.test',
    departmentId: 1,
    role: 'MANAGER',
    position: null,
  })
  await login('staff07')
  expect(await inbox()).toEqual([])
  await expect(step('approve', {})).rejects.toMatchObject(rejected(403))
  await expect(
    step('reject', { reason: 'Wrong recipient' }),
  ).rejects.toMatchObject(rejected(403))
})
