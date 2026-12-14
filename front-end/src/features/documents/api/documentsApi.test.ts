import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { env } from '@/config/env.ts'
import { enableMockDocumentContract } from '@/test/mockDocumentContract.ts'
import { setupServer } from 'msw/node'
import { delay, http, HttpResponse } from 'msw'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
enableMockDocumentContract()
afterEach(() => server.resetHandlers())
it('sends filters, omits absent params and handles 204 without JSON', async () => {
  let query = ''
  server.use(
    http.get('/api/documents', ({ request }) => {
      query = new URL(request.url).search
      return HttpResponse.json({ content: [], totalPages: 0 })
    }),
    http.delete('/api/documents/4', ({ request }) => {
      expect(new URL(request.url).searchParams.get('version')).toBe('3')
      return new HttpResponse(null, { status: 204 })
    }),
  )
  await documentsApi.list({
    direction: 'INTERNAL',
    status: 'DRAFT',
    departmentId: 2,
    page: 1,
    size: 20,
  })
  const params = new URLSearchParams(query)
  expect(Object.fromEntries(params)).toEqual({
    direction: 'INTERNAL',
    status: 'DRAFT',
    departmentId: '2',
    page: '1',
    size: '20',
  })
  await expect(documentsApi.remove(4, 3)).resolves.toBeUndefined()
})
it('cancels a pending request through the HTTP client', async () => {
  server.use(
    http.get('/api/documents/1', async () => {
      await delay(100)
      return HttpResponse.json({ id: 1 })
    }),
  )
  const controller = new AbortController()
  const pending = documentsApi.get(1, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' })
})
it('rejects the OCR service array that shares /documents', async () => {
  server.use(http.get('/api/documents', () => HttpResponse.json([{ id: 1 }])))
  await expect(
    documentsApi.list({ direction: 'INCOMING', page: 0, size: 10 }),
  ).rejects.toThrow('Unexpected /documents response')
})

it('sends docTypeId on create/list and adapts real backend DocumentResponse & HistoryResponse', async () => {
  env.mockEnabled = false
  let sentBody: Record<string, unknown> | null = null
  let listQuery = ''
  server.use(
    http.post('/api/documents', async ({ request }) => {
      sentBody = (await request.json()) as Record<string, unknown>
      return HttpResponse.json(
        {
          id: 9,
          direction: 'OUTGOING',
          docNumber: null,
          docTypeId: 1,
          summary: 'Cong van 01',
          urgencyId: 4,
          confidentialityId: 7,
          departmentId: 2,
          ownerId: 5,
          dossierId: null,
          status: 'DRAFT',
          currentApproverId: null,
          issueDate: null,
          revoked: false,
          createdAt: '2026-12-14T10:00:00Z',
        },
        { status: 201 },
      )
    }),
    http.get('/api/documents', ({ request }) => {
      listQuery = new URL(request.url).search
      return HttpResponse.json({
        content: [
          {
            id: 9,
            direction: 'OUTGOING',
            docTypeId: 1,
            summary: 'Cong van 01',
            urgencyId: 4,
            confidentialityId: 7,
            departmentId: 2,
            ownerId: 5,
            status: 'DRAFT',
            createdAt: '2026-12-14T10:00:00Z',
          },
        ],
        totalElements: 1,
        totalPages: 1,
        page: 0,
        size: 10,
      })
    }),
    http.get('/api/categories/active', () =>
      HttpResponse.json([
        { id: 1, name: 'Công văn', type: 'DOC_TYPE', isActive: true },
        { id: 4, name: 'Thường', type: 'URGENCY', isActive: true },
        { id: 7, name: 'Công khai', type: 'CONFIDENTIALITY', isActive: true },
      ]),
    ),
    http.get('/api/departments/active', () =>
      HttpResponse.json([{ id: 2, name: 'Phòng Hành chính', isActive: true }]),
    ),
    http.get('/api/documents/9/history', () =>
      HttpResponse.json([
        {
          id: 100,
          action: 'CREATE',
          fromStatus: null,
          toStatus: 'DRAFT',
          actorId: 5,
          createdAt: '2026-12-14T10:00:00Z',
        },
      ]),
    ),
  )

  const created = await documentsApi.create({
    direction: 'OUTGOING',
    summary: 'Cong van 01',
    documentTypeId: 1,
    urgencyId: 4,
    confidentialityId: 7,
    issuingOrganizationId: 3,
    departmentId: 2,
  })
  expect(sentBody).toEqual({
    direction: 'OUTGOING',
    summary: 'Cong van 01',
    docTypeId: 1,
    urgencyId: 4,
    confidentialityId: 7,
  })
  expect(created.documentTypeId).toBe(1)
  expect(created.createdBy).toBe(5)
  expect(created.version).toBeUndefined()
  expect(created.lookups.documentType.name).toBe('Công văn')
  expect(created.lookups.department.name).toBe('Phòng Hành chính')

  const page = await documentsApi.list({
    direction: 'OUTGOING',
    documentTypeId: 1,
    page: 0,
    size: 10,
  })
  expect(new URLSearchParams(listQuery).get('docTypeId')).toBe('1')
  expect(page.content[0].documentTypeName).toBe('Công văn')
  expect(page.content[0].departmentName).toBe('Phòng Hành chính')

  const history = await documentsApi.history(9)
  expect(history[0]).toMatchObject({
    id: 100,
    fromStatus: null,
    toStatus: 'DRAFT',
    actorName: 'User #5',
    occurredAt: '2026-12-14T10:00:00Z',
    action: undefined,
  })
})
