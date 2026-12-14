import { expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'

it.each([
  ['employee', ['New tasks', 'Tasks in progress', 'My drafts']],
  ['manager', ['Pending approvals', 'Incoming to assign', 'Overdue incoming']],
  ['admin', ['All documents', 'Accounts', 'Departments', 'Overdue incoming']],
])('shows the %s overview figures', async (username, labels) => {
  await renderDocumentRoute('/dashboard', username)
  for (const label of labels) {
    const card = await screen.findByRole('link', {
      name: new RegExp(`^${label}: \\d+$`),
    })
    expect(card).toBeVisible()
  }
})

it('keeps the other figures when one of them fails', async () => {
  documentServer.use(
    http.get(
      '/api/documents/pending-approvals',
      () => new HttpResponse(null, { status: 500 }),
    ),
  )
  await renderDocumentRoute('/dashboard', 'manager')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Pending approvals/,
  )
  expect(
    await screen.findByRole('link', { name: /^Incoming to assign: \d+$/ }),
  ).toBeVisible()
})

it('explains the empty task list to a manager', async () => {
  await renderDocumentRoute('/tasks', 'manager')
  expect(await screen.findByText(/assigned to employees/)).toBeVisible()
})
