import { approvalFlowsApi } from '@/features/documents/api/approvalFlowsApi.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { enableMockDocumentContract } from '@/test/mockDocumentContract.ts'
import { handlers, resetMock } from './handlers.ts'
import { api, authHttp, session } from '@/shared/api/http.ts'
import { documentStore } from './documents.ts'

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
const signal = new AbortController().signal

const path = '/documents/approval-flows/1'
const first = [{ departmentId: 1 }, { userId: 11 }]
it('persists reordered levels by type and allows only Admin writes', async () => {
  await login('admin')
  await approvalFlowsApi.replace(1, first, signal)
  const reverse = [...first].reverse()
  await approvalFlowsApi.replace(1, reverse, signal)
  expect(await approvalFlowsApi.get(1, signal)).toEqual(reverse)
  expect(await approvalFlowsApi.get(2, signal)).toEqual([])
  for (const name of ['employee', 'manager']) {
    await login(name)
    expect(await approvalFlowsApi.get(1, signal)).toEqual(reverse)
    await expect(api.put(path, { levels: first })).rejects.toMatchObject({
      response: { status: 403 },
    })
    await expect(api.delete(path)).rejects.toMatchObject({
      response: { status: 403 },
    })
  }
  await login('admin')
  await approvalFlowsApi.clear(1, signal)
  expect(await approvalFlowsApi.get(1, signal)).toEqual([])
})
it('validates all levels atomically before replacing a flow', async () => {
  await login('admin')
  const levels = Array.from({ length: 10 }, () => ({ userId: 2 }))
  await approvalFlowsApi.replace(1, levels, signal)
  for (const bad of [
    [],
    [...levels, { userId: 1 }],
    [{}],
    [{ userId: 2, departmentId: 1 }],
    [{ userId: 3 }],
    [{ userId: 5 }],
    [{ departmentId: 3 }],
    [{ userId: -1 }],
    [{ departmentId: 0 }],
  ]) {
    await expect(api.put(path, { levels: bad })).rejects.toMatchObject({
      response: { status: 400 },
    })
    expect(await approvalFlowsApi.get(1, signal)).toEqual(levels)
  }
  await expect(
    api.put('/documents/approval-flows/4', { levels: first }),
  ).rejects.toMatchObject({ response: { status: 400 } })
  expect(documentStore.documents[30].status).toBe('DRAFT')
})
