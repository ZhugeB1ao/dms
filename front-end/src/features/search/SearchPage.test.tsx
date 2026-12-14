import { expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, passthrough } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'
import { matchRanges } from '@/features/search/matchRanges.ts'

it('finds matches without case or Vietnamese accents', () => {
  expect(matchRanges('Quyết định Đầu tư', 'dinh dau')).toEqual([[6, 14]])
  // decomposed input, as some editors type it
  expect(matchRanges('Quyết định'.normalize('NFD'), 'QUYET')).toEqual([[0, 5]])
  expect(matchRanges('Quyết định', '  ')).toEqual([])
  expect(matchRanges('aaaa', 'aa')).toEqual([
    [0, 2],
    [2, 4],
  ])
})

it('searches from the header box and highlights the keyword', async () => {
  await renderDocumentRoute('/dashboard', 'admin')
  const user = userEvent.setup()
  await user.type(
    await screen.findByRole('searchbox', { name: 'Quick search' }),
    'document 31{Enter}',
  )
  expect(
    await screen.findByRole('heading', { name: 'Search documents' }),
  ).toBeVisible()
  const row = await screen.findByRole('row', { name: /Outgoing document 31/ })
  expect(row.querySelector('mark')).toHaveTextContent('document 31')
})

it('sends every filter and the sort order to the documents API', async () => {
  let query = new URLSearchParams()
  documentServer.use(
    http.get('/api/documents', ({ request }) => {
      query = new URL(request.url).searchParams
      return passthrough()
    }),
  )
  documentServer.use(
    http.get('/api/documents', ({ request }) => {
      query = new URL(request.url).searchParams
      return HttpResponse.json({
        content: [],
        page: 0,
        size: 10,
        totalElements: 0,
        totalPages: 0,
      })
    }),
  )
  await renderDocumentRoute('/search?keyword=plan', 'admin')
  const user = userEvent.setup()
  await screen.findByText('No documents match these filters.')
  await within(
    screen.getByRole('combobox', { name: 'Filter by type' }),
  ).findByRole('option', { name: 'Decision' })
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by direction' }),
    'OUTGOING',
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by status' }),
    'PUBLISHED',
  )
  await user.type(screen.getByLabelText('From date'), '2026-01-01')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Sort by' }),
    'summary:asc',
  )
  await waitFor(() =>
    expect(Object.fromEntries(query)).toEqual({
      keyword: 'plan',
      direction: 'OUTGOING',
      status: 'PUBLISHED',
      fromDate: '2026-01-01',
      sort: 'summary',
      order: 'asc',
      page: '0',
      size: '10',
    }),
  )
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  await waitFor(() => expect(query.has('direction')).toBe(false))
})
