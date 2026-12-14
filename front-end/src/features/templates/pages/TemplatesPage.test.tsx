import { expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'

const row = (name: RegExp) => screen.findByRole('row', { name })

it('lets an employee pick a template by type and opens the new draft', async () => {
  await renderDocumentRoute('/templates', 'employee')
  const user = userEvent.setup()
  await row(/Appointment decision/)
  expect(screen.queryByRole('button', { name: '+ Create template' })).toBeNull()
  expect(screen.queryByRole('row', { name: /Retired notice/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull()

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Filter by type' }),
    'Correspondence',
  )
  expect(screen.queryByRole('row', { name: /Appointment decision/ })).toBeNull()
  await user.click(
    screen.getByRole('button', { name: 'Use template Reply letter' }),
  )

  const dialog = await screen.findByRole('dialog', { name: 'Edit draft' })
  expect(
    await within(dialog).findByRole('textbox', { name: 'Summary' }),
  ).toHaveValue('Reply to your correspondence')
})

it('lets an admin create, edit, deactivate and reactivate a template', async () => {
  await renderDocumentRoute('/templates', 'admin')
  const user = userEvent.setup()
  await row(/Retired notice/)

  await user.click(screen.getByRole('button', { name: '+ Create template' }))
  let dialog = within(
    await screen.findByRole('dialog', { name: 'Create template' }),
  )
  await user.click(dialog.getByRole('button', { name: 'Create' }))
  expect(dialog.getAllByText('This field is required.')).toHaveLength(5)

  await user.type(dialog.getByLabelText('Template name'), 'Leave approval')
  await user.selectOptions(dialog.getByLabelText('Document type'), 'Decision')
  await user.selectOptions(dialog.getByLabelText('Urgency'), 'Urgent')
  await user.selectOptions(
    dialog.getByLabelText('Confidentiality'),
    'Confidential',
  )
  await user.type(dialog.getByLabelText('Default summary'), 'Approve leave')
  await user.upload(
    dialog.getByLabelText('Template file'),
    new File(['%PDF-1.4'], 'leave.pdf', { type: 'application/pdf' }),
  )
  await user.click(dialog.getByRole('button', { name: 'Create' }))
  const created = await row(/Leave approval/)
  expect(created).toHaveTextContent('leave.pdf')

  await user.click(
    within(created).getByRole('button', { name: 'Edit Leave approval' }),
  )
  dialog = within(await screen.findByRole('dialog', { name: 'Edit template' }))
  await user.clear(dialog.getByLabelText('Template name'))
  await user.type(dialog.getByLabelText('Template name'), 'Leave decision')
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  // no new file chosen: the old one stays
  const edited = await row(/Leave decision/)
  expect(edited).toHaveTextContent('leave.pdf')

  await user.click(
    within(edited).getByRole('button', { name: 'Deactivate Leave decision' }),
  )
  await user.click(
    within(
      await screen.findByRole('dialog', { name: 'Deactivate template' }),
    ).getByRole('button', { name: 'Deactivate' }),
  )
  await waitFor(() => expect(edited).toHaveTextContent('Inactive'))
  expect(
    within(edited).queryByRole('button', { name: /Use template/ }),
  ).toBeNull()

  await user.click(
    within(edited).getByRole('button', { name: 'Reactivate Leave decision' }),
  )
  expect(
    await screen.findByRole('button', { name: 'Use template Leave decision' }),
  ).toBeVisible()
})

it('shows why a draft could not be created and reloads the list', async () => {
  await renderDocumentRoute('/templates', 'employee')
  const user = userEvent.setup()
  await row(/Reply letter/)
  documentServer.use(
    http.post('/api/documents/templates/:id/drafts', () =>
      HttpResponse.json(
        { message: 'Template is no longer in use' },
        { status: 409 },
      ),
    ),
    http.get('/api/documents/templates', () => HttpResponse.json([])),
  )
  await user.click(
    screen.getByRole('button', { name: 'Use template Reply letter' }),
  )
  expect(
    await screen.findByText('Template is no longer in use'),
  ).toHaveAttribute('role', 'alert')
  expect(await screen.findByText('No templates found.')).toBeVisible()
})

it('reports a load failure', async () => {
  documentServer.use(
    http.get('/api/documents/templates', () => HttpResponse.error()),
  )
  await renderDocumentRoute('/templates', 'employee')
  expect(await screen.findByText('Unable to load templates.')).toBeVisible()
})
