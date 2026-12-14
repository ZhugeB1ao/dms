import { expect, it } from 'vitest'
import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { documentStore } from '@/mocks/documents.ts'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'

it('renders 5 tabs on outgoing document, supports keyboard navigation, and manages recipients and reply links', async () => {
  await renderDocumentRoute('/documents/33', 'admin')
  const user = userEvent.setup()

  const infoTab = await screen.findByRole('tab', { name: 'Information' })
  expect(screen.getByRole('tab', { name: 'Recipients' })).toBeVisible()
  expect(screen.getByRole('tab', { name: 'Reply documents' })).toBeVisible()
  expect(screen.getByRole('tab', { name: 'Attachments' })).toBeVisible()
  expect(screen.getByRole('tab', { name: 'Status history' })).toBeVisible()

  infoTab.focus()
  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('tab', { name: 'Recipients' })).toHaveFocus()
  expect(screen.getByRole('tab', { name: 'Recipients' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await screen.findByText('General Administration Office')
  expect(screen.getByText('Ministry of Education and Training')).toBeVisible()

  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('tab', { name: 'Reply documents' })).toHaveFocus()
  await screen.findByRole('link', { name: /Incoming document 5/ })
  expect(
    screen.getByRole('link', { name: /Incoming document 9/ }),
  ).toBeVisible()

  await user.keyboard('{End}')
  expect(screen.getByRole('tab', { name: 'Status history' })).toHaveFocus()
  await user.keyboard('{Home}')
  expect(screen.getByRole('tab', { name: 'Information' })).toHaveFocus()

  // Recipients tab CRUD + mark as sent
  await user.click(screen.getByRole('tab', { name: 'Recipients' }))
  await user.click(screen.getByRole('button', { name: 'Add recipient' }))
  const recDialog = within(
    await screen.findByRole('dialog', { name: 'Add recipient' }),
  )
  await recDialog.findByRole('option', { name: /Planning and Finance Office/ })
  await user.selectOptions(recDialog.getByLabelText(/Department/i), '3')
  await user.selectOptions(recDialog.getByLabelText(/Delivery method/i), '11')
  await user.click(recDialog.getByRole('button', { name: 'Add recipient' }))
  await screen.findByText('Planning and Finance Office')

  await user.click(
    screen.getByRole('button', {
      name: 'Mark Planning and Finance Office as sent',
    }),
  )
  const sentDialog = within(
    await screen.findByRole('dialog', { name: 'Mark recipient as sent' }),
  )
  const sentDate = sentDialog.getByLabelText(/Sent date/i)
  await user.clear(sentDate)
  await user.type(sentDate, '2026-11-23')
  await user.click(sentDialog.getByRole('button', { name: 'Confirm sent' }))
  await screen.findByText('2026-11-23')

  // Reply documents tab add & remove
  await user.click(screen.getByRole('tab', { name: 'Reply documents' }))
  await user.click(
    await screen.findByRole('button', { name: 'Link incoming document' }),
  )
  const linkDialog = within(
    await screen.findByRole('dialog', { name: 'Link incoming document' }),
  )
  await linkDialog.findByRole('option', { name: /Incoming document 1$/ })
  await user.selectOptions(linkDialog.getByLabelText(/Incoming document/i), '1')
  await user.click(linkDialog.getByRole('button', { name: 'Link document' }))
  await screen.findByRole('link', { name: /Incoming document 1/ })

  await user.click(
    screen.getByRole('button', { name: 'Unlink Incoming document 5' }),
  )
  const unlinkDialog = within(
    await screen.findByRole('dialog', { name: 'Remove reply link?' }),
  )
  await user.click(unlinkDialog.getByRole('button', { name: 'Unlink' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('link', { name: /Incoming document 5/ }),
    ).toBeNull(),
  )
})

it('allows draft owner to add recipients while disabling mark-as-sent until published', async () => {
  await renderDocumentRoute('/documents/31', 'employee')
  const user = userEvent.setup()

  await user.click(await screen.findByRole('tab', { name: 'Recipients' }))
  expect(
    await screen.findByText(
      /Publish this document to mark recipients as sent\./i,
    ),
  ).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Add recipient' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Add recipient' }),
  )
  await dialog.findByRole('option', { name: /Records and Archives Team/ })
  await user.selectOptions(dialog.getByLabelText(/Department/i), '4')
  await user.selectOptions(dialog.getByLabelText(/Delivery method/i), '12')
  await user.click(dialog.getByRole('button', { name: 'Add recipient' }))
  await screen.findByText('Records and Archives Team')
  expect(screen.queryByRole('button', { name: /Mark .* as sent/i })).toBeNull()
})

it('displays replying outgoing documents on incoming document detail and navigates to outgoing document', async () => {
  await renderDocumentRoute('/documents/5', 'admin')
  const user = userEvent.setup()

  const list = await screen.findByRole('list', {
    name: 'Replied by outgoing documents',
  })
  const link = within(list).getByRole('link', {
    name: /Outgoing document 33/,
  })
  expect(link).toHaveAttribute('href', '/documents/33')

  await user.click(link)
  await screen.findByRole('heading', { name: 'Outgoing document 33' })
  expect(screen.getByRole('tab', { name: 'Recipients' })).toBeVisible()
})

it('keeps outgoing recipients and reply links read-only for an assigned non-owner employee', async () => {
  documentStore.documents[35].assigneeIds = [4]
  await renderDocumentRoute('/documents/36', 'other')
  const user = userEvent.setup()

  await user.click(await screen.findByRole('tab', { name: 'Recipients' }))
  await screen.findByText(/No recipients assigned/i)
  expect(screen.queryByRole('button', { name: 'Add recipient' })).toBeNull()

  await user.click(screen.getByRole('tab', { name: 'Reply documents' }))
  await screen.findByText(/No incoming documents linked yet\./i)
  expect(
    screen.queryByRole('button', { name: 'Link incoming document' }),
  ).toBeNull()
})
