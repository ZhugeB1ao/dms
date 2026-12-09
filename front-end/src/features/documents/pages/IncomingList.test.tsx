import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'
import { isIncomingOverdue } from '@/features/documents/incomingDeadline.ts'

const incoming = {
  originalNumber: '45/SGDĐT',
  receivedDate: '2026-11-25',
  dueAt: '2026-11-28T10:00:00+07:00',
  registeredBy: 'manager',
}

it('filters overdue incoming documents before pagination and shares the six columns across tabs', async () => {
  const user = userEvent.setup()
  Object.assign(documentStore.documents[0], { incoming, status: 'PROCESSING' })
  Object.assign(documentStore.documents[2], { incoming, status: 'COMPLETED' })
  await renderDocumentRoute(
    '/documents/incoming?overdueOnly=true&page=0',
    'manager',
  )
  const columns = [
    'Summary',
    'Document type',
    'Responsible department',
    'Issuing organization',
    'Status',
    'Actions',
  ]
  function checkColumns() {
    const table = screen.getByRole('table', { name: 'Documents' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(columns)
  }
  await screen.findByText('1 document')
  checkColumns()
  expect(
    within(screen.getByRole('table', { name: 'Documents' })).getByText(
      'Processing',
    ).parentElement,
  ).toHaveTextContent('Overdue')
  expect(
    screen.queryByRole('link', { name: 'Incoming document 3' }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Outgoing' }))
  await screen.findByText('15 documents')
  checkColumns()
  expect(
    screen.queryByRole('button', { name: /overdue only/i }),
  ).not.toBeInTheDocument()
  expect(
    within(
      screen.getByRole('combobox', { name: 'Filter by status' }),
    ).queryByRole('option', { name: 'Processing' }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Internal' }))
  await screen.findByRole('heading', { name: 'Internal documents' })
  await screen.findByRole('table', { name: 'Documents' })
  checkColumns()
})

it('shows overdue only after the deadline and only while open', () => {
  const deadline = Date.parse(incoming.dueAt)
  expect(isIncomingOverdue({ incoming, status: 'NEW' }, deadline - 1)).toBe(
    false,
  )
  expect(isIncomingOverdue({ incoming, status: 'ASSIGNED' }, deadline)).toBe(
    false,
  )
  expect(
    isIncomingOverdue({ incoming, status: 'PROCESSING' }, deadline + 1),
  ).toBe(true)
  expect(
    isIncomingOverdue({ incoming, status: 'COMPLETED' }, deadline + 1),
  ).toBe(false)
})
