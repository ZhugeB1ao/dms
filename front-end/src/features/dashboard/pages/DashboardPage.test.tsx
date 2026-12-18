import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'

const card = async (name: string) =>
  within(await screen.findByRole('region', { name }))

/** Turns a seeded incoming document into a registered one. */
function register(id: number, status: string, employeeId?: number) {
  const doc = documentStore.documents.find((item) => item.id === id)!
  doc.status = status
  doc.incoming = {
    originalNumber: `${id}/BE`,
    receivedDate: '2026-12-01',
    dueAt: '2026-12-20T17:00:00+07:00',
    registeredBy: 'manager',
    assignment: employeeId
      ? {
          employeeId,
          employeeName: 'employee',
          assignedBy: 'manager',
          instructions: 'Review',
        }
      : undefined,
  }
}

it('counts a Manager workload and opens the matching lists', async () => {
  // Odd ids belong to department 1, even ids to department 2.
  register(1, 'NEW')
  register(3, 'NEW')
  register(2, 'NEW')
  Object.assign(
    documentStore.documents.find((doc) => doc.id === 35)!,
    {
      status: 'PENDING_APPROVAL',
      reviewerId: 2,
    },
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/dashboard', 'manager')

  const pending = await card('Pending approvals')
  expect(await pending.findByText('1')).toBeVisible()
  const awaiting = await card('Awaiting assignment')
  expect(await awaiting.findByText('2')).toBeVisible()
  expect(screen.getByText('Board of Directors')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Accounts' })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Assigned' })).toBeNull()
  const assign = awaiting.getByRole('link', { name: 'Assign incoming' })
  expect(assign).toHaveAttribute(
    'href',
    '/documents/incoming?status=NEW&departmentId=1',
  )

  await user.click(assign)
  expect(await screen.findByText('2 documents')).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Back to overview' }))

  await user.click(
    (await card('Pending approvals')).getByRole('link', {
      name: 'Review approvals',
    }),
  )
  expect(await screen.findByText('1 pending')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Back to documents' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Back to overview' })).toBeVisible()
})

it('counts Employee tasks by status and opens My tasks', async () => {
  register(1, 'ASSIGNED', 3)
  register(3, 'ASSIGNED', 3)
  register(5, 'PROCESSING', 3)
  register(7, 'ASSIGNED', 4)
  const user = userEvent.setup()
  await renderDocumentRoute('/dashboard', 'employee')

  expect(
    screen.queryByRole('region', { name: 'Awaiting assignment' }),
  ).toBeNull()
  const assigned = await card('Assigned')
  expect(await assigned.findByText('2')).toBeVisible()
  const progress = await card('In progress')
  expect(await progress.findByText('1')).toBeVisible()
  expect(
    progress.getByRole('link', { name: 'View in-progress tasks' }),
  ).toHaveAttribute('href', '/tasks?status=PROCESSING')

  await user.click(assigned.getByRole('link', { name: 'View assigned tasks' }))
  expect(await screen.findByText('2 tasks')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Back to overview' })).toBeVisible()
})

it('shows Admin totals with their active split', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/dashboard', 'admin')

  const accounts = await card('Accounts')
  expect(await accounts.findByText('28')).toBeVisible()
  expect(accounts.getByText('22 active · 6 inactive')).toBeVisible()
  const departments = await card('Departments')
  expect(await departments.findByText('4')).toBeVisible()
  expect(departments.getByText('4 active · 0 inactive')).toBeVisible()
  expect(screen.getByText('System administration')).toBeVisible()

  await user.click(accounts.getByRole('link', { name: 'Manage accounts' }))
  await user.click(
    await screen.findByRole('link', { name: 'Back to overview' }),
  )
  await user.click(
    (await card('Departments')).getByRole('link', {
      name: 'View departments',
    }),
  )
  expect(
    await screen.findByRole('link', { name: 'Back to overview' }),
  ).toBeVisible()
})

it('keeps the other figures when one source fails and retries it', async () => {
  documentServer.use(
    http.get(
      '/api/documents/pending-approvals',
      () => HttpResponse.json({}, { status: 500 }),
      { once: true },
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/dashboard', 'manager')

  const pending = await card('Pending approvals')
  expect(await pending.findByRole('alert')).toBeVisible()
  expect(
    await (await card('Awaiting assignment')).findByText('0'),
  ).toBeVisible()
  await user.click(pending.getByRole('button', { name: 'Try again' }))
  expect(await pending.findByText('0')).toBeVisible()
})

it('tells a Manager without a department why nothing can be counted', async () => {
  let listRequests = 0
  documentServer.use(
    http.get('/api/accounts/me', () =>
      HttpResponse.json({
        id: 2,
        username: 'manager',
        email: 'manager@demo.test',
        role: 'MANAGER',
        departmentId: null,
      }),
    ),
    http.get('/api/documents', () => {
      listRequests++
    }),
  )
  await renderDocumentRoute('/dashboard', 'manager')

  expect(await screen.findByText(/not assigned to a department/)).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Awaiting assignment' }),
  ).toBeNull()
  expect(
    await (await card('Pending approvals')).findByRole('link'),
  ).toBeVisible()
  expect(listRequests).toBe(0)
})
