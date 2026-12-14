import { expect, it } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { authHttp, session } from '@/shared/api/http.ts'
import OutgoingRecipientsTab from '@/features/documents/components/outgoing/OutgoingRecipientsTab.tsx'
import { documentServer } from '@/test/documentFeature.tsx'
import { http, HttpResponse } from 'msw'

async function renderRecipientsTab({
  documentId = 33,
  canManage = true,
  canMarkSent = true,
  documentStatus = 'PUBLISHED',
  username = 'admin',
} = {}) {
  const { data } = await authHttp.post('/auth/login', {
    username,
    password: 'Demo12345!',
  })
  session.set(data.accessToken, data.refreshToken)
  return render(
    <OutgoingRecipientsTab
      documentId={documentId}
      canManage={canManage}
      canMarkSent={canMarkSent}
      documentStatus={documentStatus}
    />,
  )
}

it('renders seeded recipients, validates form and adds internal and external recipients', async () => {
  await renderRecipientsTab()
  const user = userEvent.setup()

  await screen.findByText('General Administration Office')
  expect(screen.getByText('Ministry of Education and Training')).toBeVisible()
  expect(screen.getByText(/2 recipients · 1 sent/)).toBeVisible()

  // Sent row has no Edit / Remove / Mark as sent buttons
  const sentRow = screen
    .getByText('General Administration Office')
    .closest('tr')!
  expect(within(sentRow).getByText('Sent')).toBeVisible()
  expect(within(sentRow).getByText('2026-11-15')).toBeVisible()
  expect(within(sentRow).queryByRole('button')).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Add recipient' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Add recipient' }),
  )
  await dialog.findByRole('option', { name: /Planning and Finance Office/ })

  // Empty submit validates and focuses Department select
  await user.click(dialog.getByRole('button', { name: 'Add recipient' }))
  expect(dialog.getByLabelText(/Department/i)).toHaveFocus()

  // Duplicate department triggers 409 error without closing dialog
  await user.selectOptions(dialog.getByLabelText(/Department/i), '2')
  await user.selectOptions(dialog.getByLabelText(/Delivery method/i), '11')
  await user.click(dialog.getByRole('button', { name: 'Add recipient' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    /already listed as a recipient/i,
  )

  // Add valid internal department
  await user.selectOptions(dialog.getByLabelText(/Department/i), '3')
  await user.click(dialog.getByRole('button', { name: 'Add recipient' }))
  await screen.findByText('Planning and Finance Office')

  // Switch to external organization and add
  await user.click(screen.getByRole('button', { name: 'Add recipient' }))
  const orgDialog = within(
    await screen.findByRole('dialog', { name: 'Add recipient' }),
  )
  await orgDialog.findByLabelText('External')
  await user.click(orgDialog.getByLabelText('External'))
  await orgDialog.findByRole('option', {
    name: 'Ho Chi Minh City Department of Science and Technology',
  })
  expect(orgDialog.queryByLabelText(/^Department/i)).toBeNull()
  await user.selectOptions(
    orgDialog.getByLabelText(/External organization/i),
    '2',
  )
  await user.selectOptions(orgDialog.getByLabelText(/Delivery method/i), '12')
  await user.click(orgDialog.getByRole('button', { name: 'Add recipient' }))
  await screen.findByText(
    'Ho Chi Minh City Department of Science and Technology',
  )
  expect(screen.getByText(/4 recipients · 1 sent/)).toBeVisible()
})

it('edits a pending recipient, marks it as sent with a date, and removes a pending recipient', async () => {
  await renderRecipientsTab()
  const user = userEvent.setup()

  await screen.findByText('Ministry of Education and Training')

  // Edit pending external recipient to internal department 4
  await user.click(
    screen.getByRole('button', {
      name: 'Edit Ministry of Education and Training',
    }),
  )
  const editDialog = within(
    await screen.findByRole('dialog', { name: 'Edit recipient' }),
  )
  await editDialog.findByLabelText('Internal')
  await user.click(editDialog.getByLabelText('Internal'))
  await editDialog.findByRole('option', {
    name: /Records and Archives Team/,
  })
  await user.selectOptions(editDialog.getByLabelText(/Department/i), '4')
  await user.selectOptions(editDialog.getByLabelText(/Delivery method/i), '12')
  await user.click(editDialog.getByRole('button', { name: 'Save' }))
  await screen.findByText('Records and Archives Team')
  expect(screen.queryByText('Ministry of Education and Training')).toBeNull()

  // Mark as sent with specific date
  await user.click(
    screen.getByRole('button', {
      name: 'Mark Records and Archives Team as sent',
    }),
  )
  const sentDialog = within(
    await screen.findByRole('dialog', { name: 'Mark recipient as sent' }),
  )
  const dateInput = sentDialog.getByLabelText(/Sent date/i)
  expect((dateInput as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  await user.clear(dateInput)
  await user.type(dateInput, '2026-11-22')
  await user.click(sentDialog.getByRole('button', { name: 'Confirm sent' }))

  await waitFor(() => expect(screen.getByText('2026-11-22')).toBeVisible())
  expect(screen.getByText(/2 recipients · 2 sent/)).toBeVisible()

  // Add another pending recipient and remove it
  await user.click(screen.getByRole('button', { name: 'Add recipient' }))
  const addDialog = within(
    await screen.findByRole('dialog', { name: 'Add recipient' }),
  )
  await addDialog.findByRole('option', { name: /Planning and Finance Office/ })
  await user.selectOptions(addDialog.getByLabelText(/Department/i), '3')
  await user.selectOptions(addDialog.getByLabelText(/Delivery method/i), '11')
  await user.click(addDialog.getByRole('button', { name: 'Add recipient' }))
  await screen.findByText('Planning and Finance Office')

  await user.click(
    screen.getByRole('button', { name: 'Remove Planning and Finance Office' }),
  )
  const confirmDialog = within(
    await screen.findByRole('dialog', { name: 'Remove recipient?' }),
  )
  await user.click(confirmDialog.getByRole('button', { name: 'Remove' }))
  await waitFor(() =>
    expect(screen.queryByText('Planning and Finance Office')).toBeNull(),
  )
})

it('shows publish hint on draft and hides mutation buttons when read-only', async () => {
  const draftView = await renderRecipientsTab({
    documentId: 31,
    canManage: true,
    canMarkSent: false,
    documentStatus: 'DRAFT',
    username: 'employee',
  })
  await screen.findByText(/Publish this document to mark recipients as sent\./i)
  expect(screen.getByRole('button', { name: 'Add recipient' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /Mark .* as sent/i })).toBeNull()
  draftView.unmount()

  documentServer.use(
    http.get('/api/documents/33/recipients', () =>
      HttpResponse.json([
        {
          id: 2,
          documentId: 33,
          departmentId: null,
          departmentName: null,
          organizationId: 1,
          organizationName: 'Ministry of Education and Training',
          sendMethodId: 11,
          sendMethodName: 'Postal service',
          dispatchStatus: 'PENDING',
          sentDate: null,
          createdAt: '2026-11-14T04:00:00Z',
        },
      ]),
    ),
  )
  await renderRecipientsTab({
    documentId: 33,
    canManage: false,
    canMarkSent: false,
    documentStatus: 'PUBLISHED',
    username: 'admin',
  })
  await screen.findByText('Ministry of Education and Training')
  expect(screen.queryByRole('button', { name: 'Add recipient' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Edit/i })).toBeNull()
  expect(screen.queryByRole('button', { name: /Remove/i })).toBeNull()
  expect(screen.queryByRole('button', { name: /Mark .* as sent/i })).toBeNull()
})
