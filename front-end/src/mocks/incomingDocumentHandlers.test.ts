import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { enableMockDocumentContract } from '@/test/mockDocumentContract.ts'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { documentStore } from '@/mocks/documents.ts'
import { api, authHttp, session } from '@/shared/api/http.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'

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

const input = {
  originalNumber: '123/SGDĐT-VP',
  sendingOrganizationId: 1,
  receivedDate: '2026-11-30',
  dueAt: '2026-11-29T18:00:00Z',
  summary: 'Quarterly enrollment report request',
  documentTypeId: 1,
  urgencyId: 4,
  confidentialityId: 7,
}

it('validates registration, scopes assignment and records one versioned history', async () => {
  await login('employee')
  const byEmployee = await incomingDocumentsApi.register(input)
  expect(byEmployee).toMatchObject({
    status: 'NEW',
    createdBy: 3,
    departmentId: 1,
  })
  await expect(
    incomingDocumentsApi.register({
      ...input,
      originalNumber: 'x'.repeat(101),
    }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  await expect(
    incomingDocumentsApi.register({ ...input, summary: 'x'.repeat(2001) }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  resetMock()

  await login('manager')
  await expect(
    incomingDocumentsApi.register({ ...input, originalNumber: ' ' }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  await expect(
    incomingDocumentsApi.register(
      input,
      new File(['MZ'], 'invalid.exe', { type: 'application/x-msdownload' }),
    ),
  ).rejects.toMatchObject({ response: { status: 415 } })
  expect(
    (
      await documentsApi.list({
        direction: 'INCOMING',
        status: 'NEW',
        page: 0,
        size: 10,
      })
    ).totalElements,
  ).toBe(0)
  const doc = await incomingDocumentsApi.register(
    input,
    new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' }),
  )
  expect(doc).toMatchObject({
    status: 'NEW',
    version: 1,
    departmentId: 1,
    incoming: { originalNumber: input.originalNumber },
  })
  expect(await documentsApi.attachments(doc.id)).toMatchObject([
    { fileName: 'report.pdf' },
  ])
  expect(await incomingDocumentsApi.listAssignees(doc.id)).toEqual([
    { id: 3, name: 'employee' },
  ])
  const command = {
    action: 'assign' as const,
    version: 1,
    assigneeId: 3,
    instructions: ' Collect figures ',
    dueAt: input.dueAt,
  }
  await expect(
    incomingDocumentsApi.transition(doc.id, { ...command, assigneeId: 4 }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  await expect(
    incomingDocumentsApi.transition(doc.id, {
      ...command,
      instructions: 'x'.repeat(1001),
    }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  await login('employee')
  await expect(
    incomingDocumentsApi.listAssignees(doc.id),
  ).rejects.toMatchObject({
    response: { status: 403 },
  })
  await expect(
    incomingDocumentsApi.transition(doc.id, command),
  ).rejects.toMatchObject({ response: { status: 403 } })
  await login('staff07')
  await expect(
    incomingDocumentsApi.listAssignees(doc.id),
  ).rejects.toMatchObject({
    response: { status: 403 },
  })
  await expect(
    incomingDocumentsApi.transition(doc.id, command),
  ).rejects.toMatchObject({ response: { status: 403 } })
  await login('admin')
  expect(await incomingDocumentsApi.listAssignees(doc.id)).toEqual([
    { id: 3, name: 'employee' },
  ])
  await login('manager')
  const writes = await Promise.allSettled([
    incomingDocumentsApi.transition(doc.id, command),
    incomingDocumentsApi.transition(doc.id, command),
  ])
  expect(writes.filter((write) => write.status === 'fulfilled')).toHaveLength(1)
  expect(writes.find((write) => write.status === 'rejected')).toMatchObject({
    reason: { response: { status: 409 } },
  })
  expect(
    (await api.get('/documents/pending-approvals')).data.pendingCount,
  ).toBe(0)

  await login('other')
  documentStore.documents.find(({ id }) => id === doc.id)!.createdBy = 4
  expect(
    (await incomingDocumentsApi.listMyTasks({ page: 0, size: 10 })).content,
  ).toEqual([])
  expect(await documentsApi.get(doc.id)).toMatchObject({ id: doc.id })
  await expect(
    incomingDocumentsApi.transition(doc.id, { action: 'accept', version: 2 }),
  ).rejects.toMatchObject({ response: { status: 403 } })

  await login('staff03')
  for (const read of [
    documentsApi.get,
    documentsApi.attachments,
    documentsApi.history,
  ]) {
    await expect(read(doc.id)).rejects.toMatchObject({
      response: { status: 403 },
    })
  }
  await expect(
    incomingDocumentsApi.transition(doc.id, { action: 'accept', version: 2 }),
  ).rejects.toMatchObject({ response: { status: 403 } })

  await login('employee')
  expect(
    (
      await incomingDocumentsApi.listMyTasks({
        page: 0,
        size: 10,
        status: 'ASSIGNED',
      })
    ).content,
  ).toMatchObject([{ id: doc.id, status: 'ASSIGNED' }])
  await expect(
    incomingDocumentsApi.transition(doc.id, {
      action: 'complete',
      version: 2,
      result: 'Result',
    }),
  ).rejects.toMatchObject({ response: { status: 409 } })
  expect(
    await incomingDocumentsApi.transition(doc.id, {
      action: 'accept',
      version: 2,
    }),
  ).toMatchObject({ status: 'PROCESSING', version: 3 })
  await expect(
    incomingDocumentsApi.transition(doc.id, {
      action: 'complete',
      version: 3,
      result: '  ',
    }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  await expect(
    incomingDocumentsApi.transition(doc.id, {
      action: 'complete',
      version: 3,
      result: 'x'.repeat(1001),
    }),
  ).rejects.toMatchObject({ response: { status: 422 } })
  expect(
    await incomingDocumentsApi.transition(doc.id, {
      action: 'complete',
      version: 3,
      result: ' Report saved ',
    }),
  ).toMatchObject({ status: 'COMPLETED', incoming: { result: 'Report saved' } })
  await login('manager')
  await expect(
    incomingDocumentsApi.listAssignees(doc.id),
  ).rejects.toMatchObject({
    response: { status: 409 },
  })
  await expect(
    incomingDocumentsApi.transition(doc.id, { ...command, version: 4 }),
  ).rejects.toMatchObject({ response: { status: 409 } })
  await login('employee')
  expect(
    (await documentsApi.history(doc.id)).map((item) => item.incomingAction),
  ).toEqual(['register', 'assign', 'accept', 'complete'])
})
