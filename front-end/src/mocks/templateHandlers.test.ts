import {
  templatesApi,
  type TemplateInput,
} from '@/features/documents/api/templatesApi.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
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

const item: TemplateInput = {
  name: 'Holiday notice',
  direction: 'INTERNAL',
  docTypeId: 3,
  urgencyId: 4,
  confidentialityId: 7,
  summary: 'x'.repeat(2000),
}
const pdf = (name: string) =>
  new File(['%PDF-1.4 test'], name, { type: 'application/pdf' })
const path = '/documents/templates'

it('groups active templates and restricts writes to admin', async () => {
  await login('admin')
  await templatesApi.save(undefined, item, undefined, signal)
  await templatesApi.save(
    undefined,
    { ...item, name: 'Other', docTypeId: 2 },
    undefined,
    signal,
  )
  const groups = await templatesApi.list(true, signal)
  expect(groups.map((g) => g.docTypeId)).toEqual([2, 3])
  const id = groups[1].templates[0].id
  await templatesApi.setActive(id, false, signal)
  for (const name of ['employee', 'manager']) {
    await login(name)
    expect(
      (await templatesApi.list(true, signal)).map((g) => g.docTypeId),
    ).toEqual([2])
    for (const request of [
      () => templatesApi.save(undefined, item, undefined, signal),
      () => templatesApi.save(id, item, undefined, signal),
      () => templatesApi.setActive(id, true, signal),
    ]) {
      await expect(request()).rejects.toMatchObject({
        response: { status: 403 },
      })
    }
    const before = documentStore.documents.length
    await expect(templatesApi.createDraft(id, signal)).rejects.toMatchObject({
      response: { status: 409 },
    })
    expect(documentStore.documents).toHaveLength(before)
  }
  await login('admin')
  await templatesApi.setActive(id, true, signal)
  expect(await templatesApi.list(true, signal)).toEqual(groups)
})

it('copies defaults and attachments into independent editable drafts', async () => {
  await login('admin')
  await templatesApi.save(undefined, item, pdf('first.pdf'), signal)
  const id = (await templatesApi.list(true, signal))[0].templates[0].id
  await templatesApi.save(id, { ...item, name: 'Updated' }, undefined, signal)
  await login('employee')
  const first = await templatesApi.createDraft(id, signal)
  const second = await templatesApi.createDraft(id, signal)
  expect(first).not.toBe(second)
  expect(await documentsApi.get(first)).toMatchObject({
    createdBy: 3,
    departmentId: 1,
    documentTypeId: 3,
    version: 1,
    status: 'DRAFT',
    summary: item.summary,
  })
  await login('admin')
  await templatesApi.save(id, item, pdf('replacement.pdf'), signal)
  await templatesApi.setActive(id, false, signal)
  const [a, b] = [first, second].map(
    (key) => documentStore.attachments.get(key)![0],
  )
  expect(a.id).not.toBe(b.id)
  expect([a.fileName, b.fileName]).toEqual(['first.pdf', 'first.pdf'])
  expect(documentStore.attachmentDataUrls.get(a.id)).toMatch(
    /^data:application\/pdf/,
  )
  expect(documentStore.attachmentDataUrls.get(a.id)).toBe(
    documentStore.attachmentDataUrls.get(b.id),
  )
  expect(documentStore.histories.get(first)).toHaveLength(1)
})

it('rejects invalid input without changing the stored template', async () => {
  await login('admin')
  await templatesApi.save(undefined, item, undefined, signal)
  const before = await templatesApi.list(true, signal)
  const id = before[0].templates[0].id
  for (const bad of [
    { name: ' ' },
    { summary: 'x'.repeat(2001) },
    { docTypeId: 4 },
    { urgencyId: 999 },
  ]) {
    await expect(
      templatesApi.save(id, { ...item, ...bad }, undefined, signal),
    ).rejects.toMatchObject({ response: { status: 400 } })
  }
  await expect(
    templatesApi.save(id, item, new File(['bad'], 'bad.exe'), signal),
  ).rejects.toMatchObject({ response: { status: 415 } })
  await expect(
    templatesApi.save(id, item, new File([], 'empty.pdf'), signal),
  ).rejects.toMatchObject({ response: { status: 400 } })
  await expect(api.post(path + '/999/drafts')).rejects.toMatchObject({
    response: { status: 404 },
  })
  expect(await templatesApi.list(true, signal)).toEqual(before)
})

it('round trips a 2000-character template summary and rejects invalid edits atomically', async () => {
  await login('admin')
  await templatesApi.save(undefined, item, undefined, signal)
  const id = await templatesApi.createDraft(
    (await templatesApi.list(true, signal))[0].templates[0].id,
    signal,
  )
  let doc = await documentsApi.get(id)
  expect(doc.summary).toBe(item.summary)
  expect(documentStore.attachments.get(id) ?? []).toHaveLength(0)
  for (const size of [1000, 1001, 2000]) {
    const summary = 's'.repeat(size)
    doc = await documentsApi.update(id, { ...doc, summary })
    expect(doc.summary).toBe(summary)
  }
  const before = await documentsApi.get(id)
  for (const summary of ['   ', 'a'.repeat(2001)]) {
    await expect(
      documentsApi.update(id, { ...doc, summary }),
    ).rejects.toMatchObject({
      response: {
        status: 422,
        data: { fieldErrors: { summary: expect.any(String) } },
      },
    })
  }
  expect(await documentsApi.get(id)).toEqual(before)
})

it('leaves drafts, history and files untouched when copying is unavailable', async () => {
  await login('admin')
  await templatesApi.save(undefined, item, pdf('source.pdf'), signal)
  const id = (await templatesApi.list(true, signal))[0].templates[0].id
  const inventory = () => [
    documentStore.documents.length,
    documentStore.histories.size,
    documentStore.attachments.size,
    documentStore.attachmentDataUrls.size,
    documentStore.nextAttachmentId,
    documentStore.nextId,
  ]
  const before = inventory()
  await api.patch('/categories/3/deactivate')
  await expect(templatesApi.createDraft(id, signal)).rejects.toMatchObject({
    response: { status: 422 },
  })
  expect(inventory()).toEqual(before)
})
