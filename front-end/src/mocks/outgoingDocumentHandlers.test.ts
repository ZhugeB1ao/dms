import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { documentStore } from '@/mocks/documents.ts'
import { outgoingDocumentsApi } from '@/features/documents/api/outgoingDocumentsApi.ts'
import { api, authHttp, session } from '@/shared/api/http.ts'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  resetMock()
  session.clear()
  server.resetHandlers()
})

async function login(username = 'admin') {
  const { data } = await authHttp.post('/auth/login', {
    username,
    password: 'Demo12345!',
  })
  session.set(data.accessToken, data.refreshToken)
}

it('enforces auth, direction, ownership and status guards on recipients and links', async () => {
  await expect(
    api.get('/documents/33/recipients', { skipRefresh: true }),
  ).rejects.toMatchObject({ response: { status: 401 } })
  await expect(
    api.get('/documents/33/links', { skipRefresh: true }),
  ).rejects.toMatchObject({ response: { status: 401 } })

  await login('other')
  await expect(outgoingDocumentsApi.listRecipients(33)).rejects.toMatchObject({
    response: { status: 403 },
  })
  await expect(outgoingDocumentsApi.listLinks(33)).rejects.toMatchObject({
    response: { status: 403 },
  })

  await login('admin')
  await expect(outgoingDocumentsApi.listRecipients(9999)).rejects.toMatchObject(
    { response: { status: 404 } },
  )
  await expect(outgoingDocumentsApi.listRecipients(1)).rejects.toMatchObject({
    response: { status: 400 },
  })
  await expect(outgoingDocumentsApi.listRecipients(61)).rejects.toMatchObject({
    response: { status: 400 },
  })

  await login('employee')
  await expect(
    outgoingDocumentsApi.addRecipient(32, {
      departmentId: 1,
      organizationId: null,
      sendMethodId: 11,
    }),
  ).rejects.toMatchObject({ response: { status: 403 } })

  documentStore.documents[32].status = 'RECALLED'
  await expect(
    outgoingDocumentsApi.addRecipient(33, {
      departmentId: 3,
      organizationId: null,
      sendMethodId: 11,
    }),
  ).rejects.toMatchObject({ response: { status: 409 } })
  await expect(outgoingDocumentsApi.addReplyLink(33, 1)).rejects.toMatchObject({
    response: { status: 409 },
  })
})

it('validates XOR recipients, active lookups, duplicates, CRUD and sent locking', async () => {
  await login('admin')
  const initial = await outgoingDocumentsApi.listRecipients(33)
  expect(initial).toHaveLength(2)
  expect(initial[0]).toMatchObject({
    departmentId: 2,
    organizationId: null,
    dispatchStatus: 'SENT',
    sentDate: '2026-11-15',
  })
  expect(initial[1]).toMatchObject({
    departmentId: null,
    organizationId: 1,
    dispatchStatus: 'PENDING',
    sentDate: null,
  })

  await expect(
    outgoingDocumentsApi.addRecipient(33, {
      departmentId: null,
      organizationId: null,
      sendMethodId: 11,
    }),
  ).rejects.toMatchObject({ response: { status: 400 } })

  await expect(
    outgoingDocumentsApi.addRecipient(33, {
      departmentId: 3,
      organizationId: 2,
      sendMethodId: 11,
    }),
  ).rejects.toMatchObject({ response: { status: 400 } })

  await expect(
    outgoingDocumentsApi.addRecipient(33, {
      departmentId: 3,
      organizationId: null,
      sendMethodId: 1,
    }),
  ).rejects.toMatchObject({ response: { status: 400 } })

  await expect(
    outgoingDocumentsApi.addRecipient(33, {
      departmentId: 2,
      organizationId: null,
      sendMethodId: 11,
    }),
  ).rejects.toMatchObject({ response: { status: 409 } })

  const addedDept = await outgoingDocumentsApi.addRecipient(33, {
    departmentId: 3,
    organizationId: null,
    sendMethodId: 11,
  })
  expect(addedDept).toMatchObject({
    departmentId: 3,
    departmentName: 'Planning and Finance Office',
    organizationId: null,
    sendMethodId: 11,
    sendMethodName: 'Postal service',
    dispatchStatus: 'PENDING',
    sentDate: null,
  })

  const addedOrg = await outgoingDocumentsApi.addRecipient(33, {
    departmentId: null,
    organizationId: 2,
    sendMethodId: 12,
  })
  expect(addedOrg).toMatchObject({
    departmentId: null,
    organizationId: 2,
    organizationName: 'Ho Chi Minh City Department of Science and Technology',
    dispatchStatus: 'PENDING',
  })

  const updated = await outgoingDocumentsApi.updateRecipient(33, addedDept.id, {
    departmentId: 4,
    organizationId: null,
    sendMethodId: 12,
  })
  expect(updated).toMatchObject({
    id: addedDept.id,
    departmentId: 4,
    departmentName: 'Records and Archives Team',
    sendMethodId: 12,
  })

  await expect(
    outgoingDocumentsApi.updateRecipient(33, initial[0].id, {
      departmentId: 4,
      organizationId: null,
      sendMethodId: 12,
    }),
  ).rejects.toMatchObject({ response: { status: 409 } })
  await expect(
    outgoingDocumentsApi.removeRecipient(33, initial[0].id),
  ).rejects.toMatchObject({ response: { status: 409 } })

  await outgoingDocumentsApi.removeRecipient(33, addedOrg.id)
  const afterDelete = await outgoingDocumentsApi.listRecipients(33)
  expect(afterDelete.some((r) => r.id === addedOrg.id)).toBe(false)
})

it('marks recipients as sent only on PUBLISHED outgoing documents and validates date', async () => {
  await login('employee')
  const draftRec = await outgoingDocumentsApi.addRecipient(31, {
    departmentId: 2,
    organizationId: null,
    sendMethodId: 11,
  })
  await expect(
    outgoingDocumentsApi.markRecipientSent(31, draftRec.id, '2026-11-20'),
  ).rejects.toMatchObject({ response: { status: 409 } })

  await expect(
    outgoingDocumentsApi.markRecipientSent(33, 2, '20-11-2026'),
  ).rejects.toMatchObject({
    response: {
      status: 400,
      data: { fieldErrors: { sentDate: expect.any(String) } },
    },
  })

  const marked = await outgoingDocumentsApi.markRecipientSent(
    33,
    2,
    '2026-11-20',
  )
  expect(marked).toMatchObject({
    id: 2,
    dispatchStatus: 'SENT',
    sentDate: '2026-11-20',
  })

  await expect(
    outgoingDocumentsApi.markRecipientSent(33, 2, '2026-11-21'),
  ).rejects.toMatchObject({ response: { status: 409 } })

  const second = await outgoingDocumentsApi.addRecipient(33, {
    departmentId: 3,
    organizationId: null,
    sendMethodId: 12,
  })
  const defaultDated = await outgoingDocumentsApi.markRecipientSent(
    33,
    second.id,
  )
  expect(defaultDated.dispatchStatus).toBe('SENT')
  expect(defaultDated.sentDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

it('links one outgoing document to multiple incoming documents, rejects wrong directions, and shows repliedBy on incoming', async () => {
  await login('admin')
  const outgoingLinks = await outgoingDocumentsApi.listLinks(33)
  expect(outgoingLinks.repliedTo.map((l) => l.targetDocumentId)).toEqual([5, 9])
  expect(outgoingLinks.repliedBy).toEqual([])

  const incomingLinks = await outgoingDocumentsApi.listLinks(5)
  expect(incomingLinks.repliedTo).toEqual([])
  expect(incomingLinks.repliedBy).toHaveLength(1)
  expect(incomingLinks.repliedBy[0]).toMatchObject({
    sourceDocumentId: 33,
    targetDocumentId: 5,
    linkType: 'REPLY',
    relatedDocument: {
      id: 33,
      direction: 'OUTGOING',
      summary: 'Outgoing document 33',
    },
  })

  const added = await outgoingDocumentsApi.addReplyLink(33, 1)
  expect(added).toMatchObject({
    sourceDocumentId: 33,
    targetDocumentId: 1,
    linkType: 'REPLY',
    relatedDocument: { id: 1, direction: 'INCOMING' },
  })

  await expect(outgoingDocumentsApi.addReplyLink(33, 5)).rejects.toMatchObject({
    response: { status: 409 },
  })

  await expect(outgoingDocumentsApi.addReplyLink(33, 31)).rejects.toMatchObject(
    { response: { status: 400 } },
  )
  await expect(outgoingDocumentsApi.addReplyLink(33, 61)).rejects.toMatchObject(
    { response: { status: 400 } },
  )
  await expect(outgoingDocumentsApi.addReplyLink(33, 33)).rejects.toMatchObject(
    { response: { status: 400 } },
  )
  await expect(outgoingDocumentsApi.addReplyLink(1, 5)).rejects.toMatchObject({
    response: { status: 400 },
  })
  await expect(outgoingDocumentsApi.addReplyLink(61, 5)).rejects.toMatchObject({
    response: { status: 400 },
  })
  await expect(
    api.post('/documents/33/links', { targetDocumentId: 1, linkType: 'OTHER' }),
  ).rejects.toMatchObject({ response: { status: 400 } })

  await outgoingDocumentsApi.removeReplyLink(33, added.id)
  const afterRemove = await outgoingDocumentsApi.listLinks(33)
  expect(afterRemove.repliedTo.map((l) => l.targetDocumentId)).toEqual([5, 9])

  // Visibility filter on repliedBy: private draft outgoing doc in dept 2 is hidden from dept 1 employee
  await outgoingDocumentsApi.addReplyLink(34, 5)
  await login('employee')
  const employeeIncomingLinks = await outgoingDocumentsApi.listLinks(5)
  expect(
    employeeIncomingLinks.repliedBy.map((l) => l.sourceDocumentId),
  ).toEqual([33])
})
