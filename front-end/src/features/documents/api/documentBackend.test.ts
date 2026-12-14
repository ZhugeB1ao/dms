import { dossiersApi } from '@/features/dossiers/api/dossiersApi.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import { documentsApi } from './documentsApi.ts'
import { incomingDocumentsApi } from './incomingDocumentsApi.ts'
import { documentWorkflowApi } from './documentWorkflowApi.ts'

const server = setupServer(
  http.get('/api/documents/:id/participants', () => HttpResponse.json([])),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const document = {
  id: 31,
  direction: 'INCOMING',
  docNumber: null,
  docTypeId: 5,
  summary: 'Kế hoạch đào tạo',
  urgencyId: 7,
  confidentialityId: 8,
  departmentId: 2,
  ownerId: 11,
  dossierId: null,
  status: 'ASSIGNED',
  currentApproverId: null,
  currentApproverDepartmentId: null,
  approvalStep: null,
  issueDate: null,
  revoked: false,
  incomingNumber: '4/2026',
  receivedDate: '2026-12-14',
  sender: 'Education Office',
  createdAt: '2026-12-14T07:00:00Z',
  incoming: {
    originalNumber: '15/SGD',
    sendingOrganizationId: 10,
    dueAt: '2026-12-18T10:00:00Z',
    registeredBy: 11,
    assigneeId: 23,
    assignedBy: 11,
    instructions: 'Review the document.',
    result: null,
  },
}

const page = {
  content: [document],
  totalElements: 13,
  totalPages: 2,
  page: 1,
  size: 10,
}
const label = (id: number, name: string) => ({ id, name, isActive: true })

function lookups() {
  server.use(
    http.get('/api/categories/active', () =>
      HttpResponse.json([
        { ...label(5, 'Official letter'), type: 'DOC_TYPE' },
        { ...label(7, 'Normal'), type: 'URGENCY' },
        { ...label(8, 'Public'), type: 'CONFIDENTIALITY' },
      ]),
    ),
    http.get('/api/departments/active', () =>
      HttpResponse.json([label(2, 'Academic Affairs')]),
    ),
    http.get('/api/organizations/active', () =>
      HttpResponse.json([label(10, 'Education Office')]),
    ),
  )
}

it('sends BE-6 filters and sort, then maps real results without changing pagination', async () => {
  lookups()
  server.use(
    http.get('/api/documents', ({ request }) => {
      expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
        docTypeId: '5',
        keyword: 'ke hoach',
        page: '1',
        size: '10',
        sort: 'createdAt',
        order: 'asc',
      })
      return HttpResponse.json(page)
    }),
  )
  await expect(
    documentsApi.list({
      documentTypeId: 5,
      keyword: 'ke hoach',
      sort: 'oldest',
      page: 1,
      size: 10,
    }),
  ).resolves.toMatchObject({
    totalElements: 13,
    totalPages: 2,
    page: 1,
    content: [
      {
        id: 31,
        documentTypeId: 5,
        documentTypeName: 'Official letter',
        departmentName: 'Academic Affairs',
        createdBy: 11,
        incoming: { originalNumber: '15/SGD', assignment: { employeeId: 23 } },
      },
    ],
  })
})

it('keeps document details usable when a catalog is unavailable', async () => {
  lookups()
  server.use(
    http.get(
      '/api/categories/active',
      () => new HttpResponse(null, { status: 503 }),
    ),
    http.get('/api/documents/31', () => HttpResponse.json(document)),
  )
  const detail = await documentsApi.get(31)
  expect(detail.version).toBeUndefined()
  expect(detail.lookups).toMatchObject({
    documentType: { id: 5, name: '#5' },
    department: { id: 2, name: 'Academic Affairs' },
    issuingOrganization: { id: 10, name: 'Education Office' },
  })
})

it('maps BE-5 My tasks and sends a transition without the mock version field', async () => {
  lookups()
  server.use(
    http.get('/api/documents/incoming/my-tasks', ({ request }) => {
      expect(new URL(request.url).searchParams.get('status')).toBe('ASSIGNED')
      return HttpResponse.json({ ...page, page: 0 })
    }),
    http.post('/api/documents/31/incoming/transition', async ({ request }) => {
      expect(await request.json()).toEqual({ action: 'accept' })
      return HttpResponse.json({ ...document, status: 'PROCESSING' })
    }),
  )
  await expect(
    incomingDocumentsApi.listMyTasks({ status: 'ASSIGNED', page: 0, size: 10 }),
  ).resolves.toMatchObject({
    totalElements: 13,
    content: [{ incoming: { assignment: { employeeId: 23 } } }],
  })
  await expect(
    incomingDocumentsApi.transition(31, { action: 'accept', version: 3 }),
  ).resolves.toMatchObject({
    status: 'PROCESSING',
    lookups: { department: { id: 2 } },
  })
})

it('routes approval actions to the real endpoint and preserves the updated state', async () => {
  lookups()
  server.use(
    http.post('/api/documents/31/revoke', async ({ request }) => {
      expect(await request.json()).toEqual({ reason: 'Wrong number' })
      return HttpResponse.json({
        ...document,
        direction: 'OUTGOING',
        incoming: null,
        status: 'DRAFT',
        revoked: true,
      })
    }),
  )
  await expect(
    documentWorkflowApi.transition(31, {
      action: 'recall',
      reason: 'Wrong number',
      version: 3,
    }),
  ).resolves.toMatchObject({
    status: 'DRAFT',
    revoked: true,
    issueDate: undefined,
    documentNumber: undefined,
    lookups: { department: { id: 2 } },
  })
})

it('sends JSON when approving without an optional comment', async () => {
  lookups()
  server.use(
    http.post('/api/documents/31/approve', async ({ request }) => {
      expect(request.headers.get('content-type')).toContain('application/json')
      expect(await request.json()).toEqual({})
      return HttpResponse.json({ ...document, status: 'PUBLISHED' })
    }),
  )
  await expect(
    documentWorkflowApi.transition(31, { action: 'approve' }),
  ).resolves.toMatchObject({ status: 'PUBLISHED' })
})

it('maps type labels in a dossier and retains names or IDs on catalog failure', async () => {
  lookups()
  server.use(
    http.get('/api/dossiers/1/documents', () =>
      HttpResponse.json([
        document,
        { ...document, id: 32, documentTypeName: 'Existing' },
      ]),
    ),
  )
  expect(await dossiersApi.listDocuments(1)).toMatchObject([
    { documentTypeName: 'Official letter' },
    { documentTypeName: 'Existing' },
  ])
  server.use(
    http.get(
      '/api/categories/active',
      () => new HttpResponse(null, { status: 503 }),
    ),
  )
  expect(await dossiersApi.listDocuments(1)).toMatchObject([
    { documentTypeName: '#5' },
    { documentTypeName: 'Existing' },
  ])
})

it('only forwards genuine string OCR excerpts to search results', async () => {
  lookups()
  server.use(
    http.get('/api/documents', () =>
      HttpResponse.json({
        ...page,
        content: [
          { ...document, ocrSnippet: 'Found in a scan' },
          document,
          { ...document, ocrSnippet: 123 },
        ],
      }),
    ),
  )
  const { content } = await documentsApi.list({ page: 0, size: 10 })
  expect(content.map((row) => row.ocrSnippet)).toEqual([
    'Found in a scan',
    undefined,
    undefined,
  ])
})
it('preserves both the reason and the revoked number', async () => {
  server.use(
    http.get('/api/documents/31/history', () =>
      HttpResponse.json([
        {
          id: 4,
          action: 'REVOKE',
          comment: 'Typo',
          docNumberSnapshot: '1/2026/DEC',
          actorId: 2,
          fromStatus: 'PUBLISHED',
          toStatus: 'DRAFT',
          createdAt: document.createdAt,
        },
      ]),
    ),
  )
  expect(await documentsApi.history(31)).toMatchObject([
    { action: 'recall', note: 'Typo', docNumberSnapshot: '1/2026/DEC' },
  ])
})
