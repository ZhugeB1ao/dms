import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { env } from '@/config/env.ts'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'

const findTable = () => screen.findByRole('table', { name: 'Search results' })
const marks = (table: HTMLElement) =>
  Array.from(table.querySelectorAll('mark'), (mark) => mark.textContent)

it('searches and opens a backend document with an accent-insensitive highlight', async () => {
  env.mockEnabled = false
  const row = {
    id: 210,
    direction: 'OUTGOING',
    summary: 'Kế hoạch đào tạo',
    docTypeId: 1,
    urgencyId: 4,
    confidentialityId: 7,
    departmentId: 2,
    ownerId: 4,
    docNumber: '15/2026/QĐ',
    status: 'PUBLISHED',
    createdAt: '2026-12-14T00:00:00Z',
  }
  documentServer.use(
    http.get('/api/documents', ({ request }) => {
      const query = new URL(request.url).searchParams
      expect(query.get('sort')).toBe('createdAt')
      expect(query.get('order')).toBe('desc')
      return HttpResponse.json({
        content: [row],
        totalPages: 1,
        totalElements: 1,
        page: 0,
        size: 10,
      })
    }),
    http.get('/api/documents/210', () => HttpResponse.json(row)),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/search?keyword=ke+hoach')
  const table = await findTable()
  expect(marks(table)).toEqual(['Kế hoạch'])
  expect(within(table).getByText(/15\/2026\/QĐ/)).toBeVisible()
  await user.click(
    within(table).getByRole('link', { name: 'Open Kế hoạch đào tạo' }),
  )
  expect(
    await screen.findByRole('heading', { name: 'Kế hoạch đào tạo' }),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Back to results' })).toHaveAttribute(
    'href',
    '/search?keyword=ke+hoach',
  )
})

it('waits for a keyword or a filter before searching', async () => {
  let requests = 0
  documentServer.use(
    http.get('/api/documents', () => {
      requests++
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/search')
  expect(
    await screen.findByRole('heading', { name: 'Find a document' }),
  ).toBeVisible()
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryByText(/\d+ documents?$/)).toBeNull()
  expect(requests).toBe(0)

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by direction' }),
    'OUTGOING',
  )
  await findTable()
  expect(screen.getByText('30 documents')).toBeVisible()
})

it('highlights matches, sorts the whole result set and resets the page', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/search?keyword=document')
  let table = await findTable()
  expect(screen.getByText('90 documents')).toBeVisible()
  expect(
    within(table).getByRole('link', { name: 'Open Internal document 90' }),
  ).toBeVisible()
  expect(marks(table)[0]).toBe('document')

  await user.click(screen.getByRole('button', { name: 'Next page' }))
  expect(
    await screen.findByRole('link', { name: 'Open Internal document 80' }),
  ).toBeVisible()
  expect(screen.getByText('Page 2 / 9')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Oldest' }))
  expect(
    await screen.findByRole('link', { name: 'Open Incoming document 1' }),
  ).toBeVisible()
  expect(screen.getByText('Page 1 / 9')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Oldest' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  table = await findTable()
  expect(within(table).getAllByRole('row')).toHaveLength(11)
})

it('applies a typed keyword with the chosen filters', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/search?page=3&direction=INCOMING')
  await findTable()
  await user.type(
    screen.getByRole('searchbox', { name: 'Search keyword' }),
    'document 12',
  )
  expect(
    await screen.findByRole('link', { name: 'Open Incoming document 12' }),
  ).toBeVisible()
  expect(screen.getByText('1 document')).toBeVisible()
  expect(screen.getByText('Page 1 / 1')).toBeVisible()
})

it('renders special characters and an OCR-only hit safely', async () => {
  documentStore.documents[0].summary = 'Budget a+b <c> (draft)'
  documentStore.documents[1].documentNumber = 'CV-002'
  documentStore.attachments.set(2, [
    {
      id: 901,
      documentId: 2,
      fileGroupId: 'g901',
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
      fileSize: 1,
      versionNo: 1,
      isCurrent: true,
      uploadedBy: 1,
      uploadedAt: '2026-11-01T00:00:00Z',
      ocrStatus: 'DONE',
    },
  ])
  documentStore.ocrTexts.set(901, 'Scanned: the A+B <C> annex.')
  await renderDocumentRoute(
    `/search?${new URLSearchParams({ keyword: 'a+b <c>' })}`,
  )
  const table = await findTable()
  expect(screen.getByRole('searchbox', { name: 'Search keyword' })).toHaveValue(
    'a+b <c>',
  )
  expect(marks(table)).toEqual(['A+B <C>', 'a+b <c>'])
  expect(table.querySelector('c')).toBeNull()
  expect(within(table).getByText(/CV-002/)).toBeVisible()
})

it('opens a result and returns to the same query', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/search?keyword=document&sort=oldest&page=1')
  await user.click(
    await screen.findByRole('link', { name: 'Open Incoming document 11' }),
  )
  const back = await screen.findByRole('link', { name: 'Back to results' })
  expect(back).toHaveAttribute(
    'href',
    '/search?keyword=document&sort=oldest&page=1',
  )
  await user.click(back)
  await findTable()
  expect(screen.getByText('Page 2 / 9')).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Open Incoming document 11' }),
  ).toBeVisible()
})

it('offers to clear a search without results', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/search?keyword=nothing-like-this')
  expect(
    await screen.findByRole('heading', { name: 'No matching documents' }),
  ).toBeVisible()
  expect(screen.getByText('0 documents')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(
    await screen.findByRole('heading', { name: 'Find a document' }),
  ).toBeVisible()
  expect(screen.getByRole('searchbox', { name: 'Search keyword' })).toHaveValue(
    '',
  )
})

it('keeps the query and retries after a failure', async () => {
  documentServer.use(
    http.get('/api/documents', () => HttpResponse.json({}, { status: 500 }), {
      once: true,
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/search?keyword=document')
  expect(
    await screen.findByRole('heading', {
      name: 'Could not load search results',
    }),
  ).toBeVisible()
  expect(screen.queryByText(/\d+ documents?$/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await findTable()
  expect(screen.getByText('90 documents')).toBeVisible()
})

it('returns to the last page when the URL points past it', async () => {
  await renderDocumentRoute('/search?keyword=document&page=40')
  await findTable()
  expect(screen.getByText('Page 9 / 9')).toBeVisible()
})
