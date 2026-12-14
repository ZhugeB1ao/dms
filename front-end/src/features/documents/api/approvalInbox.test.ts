import { readAllPages } from './readAllPages.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import type { User } from '@/shared/types/domain.ts'
import { documentWorkflowApi } from './documentWorkflowApi.ts'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const manager: User = {
  id: '7',
  departmentId: '3',
  roles: ['MANAGER'],
  displayName: 'M',
}
const query = { page: 0, size: 10 } as const

it('reads the unfiltered pending count from the real reviewer inbox', async () => {
  const requests: string[] = []
  server.use(
    http.get('/api/documents/pending-approvals', ({ request }) => {
      requests.push(request.url)
      return HttpResponse.json({
        content: [],
        page: 0,
        size: 10,
        totalElements: 0,
        totalPages: 0,
        pendingCount: 3,
      })
    }),
  )
  await expect(documentWorkflowApi.pendingCount(manager)).resolves.toBe(3)
  await expect(
    documentWorkflowApi.pending(query, { ...manager, roles: ['EMPLOYEE'] }),
  ).rejects.toThrow(/access required/i)
  expect(requests).toHaveLength(1)
})

it('rejects incomplete pages when loading reviewer choices', async () => {
  await expect(
    readAllPages(async () => ({
      page: 0,
      size: 100,
      content: [],
      totalElements: 2,
      totalPages: 1,
    })),
  ).rejects.toThrow(/incomplete/i)
})

it('rejects duplicate records across pages instead of counting twice', async () => {
  await expect(
    readAllPages(async (page) => ({
      content: [{ id: 1 }],
      size: 1,
      page,
      totalPages: 2,
      totalElements: 2,
    })),
  ).rejects.toThrow(/page changed/i)
})

it('stops reading after the in-flight page is cancelled', async () => {
  const controller = new AbortController()
  const seen: number[] = []
  await expect(
    readAllPages(async (page) => {
      seen.push(page)
      controller.abort()
      return {
        content: [{ id: 1 }],
        size: 1,
        page,
        totalPages: 2,
        totalElements: 2,
      }
    }, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(seen).toEqual([0])
})
