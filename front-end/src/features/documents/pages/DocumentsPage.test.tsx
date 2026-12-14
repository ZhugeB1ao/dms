import { expect, it, vi } from 'vitest'
import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderDocumentRoute, documentServer } from '@/test/documentFeature.tsx'

it('pages and combines filters at the API, resets page and switches direction', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/incoming?page=1&size=10')
  await screen.findByText('Page 2 / 3')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by status' }),
    'DRAFT',
  )
  await screen.findByText('Page 1 / 1')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by department' }),
    '2',
  )
  await screen.findByText('5 documents')
  expect(within(screen.getByRole('table')).getAllByText('Draft')).toHaveLength(
    5,
  )
  await user.click(
    within(
      screen.getByRole('navigation', { name: 'Document directions' }),
    ).getByRole('link', { name: 'Outgoing' }),
  )
  await screen.findByRole('heading', { name: 'Outgoing documents' })
  await screen.findByText('30 documents')
  await user.click(
    within(
      screen.getByRole('navigation', { name: 'Document directions' }),
    ).getByRole('link', { name: 'Internal' }),
  )
  await screen.findByRole('heading', { name: 'Internal documents' })
  await screen.findByText('30 documents')
  const nav = within(screen.getByRole('navigation', { name: 'Navigation' }))
  expect(nav.getByRole('link', { name: 'Documents' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await user.click(
    within(screen.getByRole('table')).getByRole('link', {
      name: 'Internal document 90',
    }),
  )
  await screen.findByRole('heading', { name: 'Internal document 90' })
  expect(nav.getByRole('link', { name: 'Documents' })).toHaveAttribute(
    'aria-current',
    'page',
  )
})
it('normalizes malformed query and allows retry after an API error', async () => {
  documentServer.use(
    http.get('/api/documents', () => new HttpResponse(null, { status: 500 })),
  )
  await renderDocumentRoute(
    '/documents/internal?page=NaN&size=7&departmentId=abc',
  )
  await screen.findByRole('alert')
  documentServer.resetHandlers()
  await userEvent.click(screen.getByRole('button', { name: 'Retry documents' }))
  await screen.findByText('Page 1 / 3')
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(11)
})
it('removes document data after logout', async () => {
  await renderDocumentRoute()
  await screen.findByRole('table')
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  await waitFor(() =>
    expect(screen.queryByRole('table')).not.toBeInTheDocument(),
  )
})

it('opens the detail page when a row is clicked outside the link', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute()
  const table = await screen.findByRole('table', { name: 'Documents' })
  const row = within(table).getAllByRole('row')[1]
  await user.click(within(row).getAllByRole('cell')[1])
  await waitFor(() =>
    expect(screen.queryByRole('table', { name: 'Documents' })).toBeNull(),
  )
})

it('filters documents by keyword matching OCR text', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/incoming', 'admin')
  await screen.findByText('30 documents')

  const searchInput = screen.getByRole('searchbox', {
    name: 'Search documents and OCR text',
  })
  await user.type(searchInput, 'scholarship')

  await screen.findByText('1 document')
  expect(
    within(screen.getByRole('table')).getByRole('link', {
      name: 'Incoming document 1',
    }),
  ).toBeVisible()
})

it('exports filtered results as Excel and PDF and shows row-limit errors', async () => {
  const user = userEvent.setup()
  const requests: URLSearchParams[] = []
  documentServer.use(
    http.get('/api/documents/export', ({ request }) => {
      const q = new URL(request.url).searchParams
      requests.push(q)
      const format = q.get('format')
      if (q.get('keyword') === 'too-many') {
        return HttpResponse.json(
          {
            message:
              'Export exceeds the 5,000-row limit. Please narrow your filters and try again.',
          },
          { status: 400 },
        )
      }
      return new HttpResponse(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          'Content-Type':
            format === 'pdf'
              ? 'application/pdf'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="danh-sach-van-ban.${format}"`,
        },
      })
    }),
  )

  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  const downloads: string[] = []
  URL.createObjectURL = vi.fn(() => 'blob:mock-export')
  URL.revokeObjectURL = vi.fn()
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })

  try {
    await renderDocumentRoute('/documents/incoming')
    await screen.findByText('30 documents')
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by status' }),
      'DRAFT',
    )
    await screen.findByText('10 documents')
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by department' }),
      '2',
    )
    await screen.findByText('5 documents')

    await user.click(screen.getByRole('button', { name: 'Export Excel' }))
    await waitFor(() => expect(downloads).toHaveLength(1))
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(downloads[0]).toBe('danh-sach-van-ban.xlsx')
    expect(requests[0].get('format')).toBe('xlsx')
    expect(requests[0].get('direction')).toBe('INCOMING')
    expect(requests[0].get('status')).toBe('DRAFT')
    expect(requests[0].get('departmentId')).toBe('2')

    await user.click(screen.getByRole('button', { name: 'Export PDF' }))
    await waitFor(() => expect(downloads).toHaveLength(2))
    expect(downloads[1]).toBe('danh-sach-van-ban.pdf')
    expect(requests[1].get('format')).toBe('pdf')
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2), {
      timeout: 2500,
    })

    await user.type(
      screen.getByRole('searchbox', { name: 'Search documents and OCR text' }),
      'too-many',
    )
    await screen.findByText('0 documents')
    await user.click(screen.getByRole('button', { name: 'Export Excel' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Export exceeds the 5,000-row limit. Please narrow your filters and try again.',
    )
  } finally {
    clickSpy.mockRestore()
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  }
})
