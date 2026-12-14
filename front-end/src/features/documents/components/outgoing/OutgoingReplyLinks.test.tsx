import { expect, it } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { authHttp, session } from '@/shared/api/http.ts'
import OutgoingReplyLinksTab from '@/features/documents/components/outgoing/OutgoingReplyLinksTab.tsx'
import IncomingRepliedBySection from '@/features/documents/components/outgoing/IncomingRepliedBySection.tsx'
import { documentServer } from '@/test/documentFeature.tsx'
import { http, HttpResponse } from 'msw'

async function login(username = 'admin') {
  const { data } = await authHttp.post('/auth/login', {
    username,
    password: 'Demo12345!',
  })
  session.set(data.accessToken, data.refreshToken)
}

it('lists seeded reply links, validates and adds multiple incoming links, and unlinks', async () => {
  await login('admin')
  render(
    <MemoryRouter>
      <OutgoingReplyLinksTab documentId={33} canManage={true} />
    </MemoryRouter>,
  )
  const user = userEvent.setup()

  const list = await screen.findByRole('list', { name: 'Reply links' })
  expect(
    within(list).getByRole('link', { name: /Incoming document 5/ }),
  ).toHaveAttribute('href', '/documents/5')
  expect(
    within(list).getByRole('link', { name: /Incoming document 9/ }),
  ).toHaveAttribute('href', '/documents/9')
  expect(screen.getByText(/Replying to 2 incoming documents/)).toBeVisible()

  await user.click(
    screen.getByRole('button', { name: 'Link incoming document' }),
  )
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Link incoming document' }),
  )
  await dialog.findByRole('option', { name: /Incoming document 1$/ })
  expect(
    dialog.queryByRole('option', { name: /Incoming document 5$/ }),
  ).toBeNull()

  // Empty submit validates and focuses Incoming document select
  await user.click(dialog.getByRole('button', { name: 'Link document' }))
  expect(dialog.getByLabelText(/Incoming document/i)).toHaveFocus()

  await user.selectOptions(dialog.getByLabelText(/Incoming document/i), '1')
  await user.click(dialog.getByRole('button', { name: 'Link document' }))

  await within(list).findByRole('link', { name: /Incoming document 1/ })
  expect(screen.getByText(/Replying to 3 incoming documents/)).toBeVisible()

  // Unlink Incoming document 5
  await user.click(
    screen.getByRole('button', { name: 'Unlink Incoming document 5' }),
  )
  const confirmDialog = within(
    await screen.findByRole('dialog', { name: 'Remove reply link?' }),
  )
  await user.click(confirmDialog.getByRole('button', { name: 'Unlink' }))

  await waitFor(() =>
    expect(
      within(list).queryByRole('link', { name: /Incoming document 5/ }),
    ).toBeNull(),
  )
  expect(screen.getByText(/Replying to 2 incoming documents/)).toBeVisible()
})

it('hides reply link mutation buttons when read-only', async () => {
  await login('admin')
  render(
    <MemoryRouter>
      <OutgoingReplyLinksTab documentId={33} canManage={false} />
    </MemoryRouter>,
  )
  await screen.findByRole('link', { name: /Incoming document 5/ })
  expect(
    screen.queryByRole('button', { name: 'Link incoming document' }),
  ).toBeNull()
  expect(screen.queryByRole('button', { name: /Unlink/i })).toBeNull()
})

it('renders replied-by outgoing documents, empty state, and error retry on incoming documents', async () => {
  await login('admin')
  const first = render(
    <MemoryRouter>
      <IncomingRepliedBySection documentId={5} />
    </MemoryRouter>,
  )
  const list = await screen.findByRole('list', {
    name: 'Replied by outgoing documents',
  })
  expect(
    within(list).getByRole('link', { name: /Outgoing document 33/ }),
  ).toHaveAttribute('href', '/documents/33')
  first.unmount()

  const emptyView = render(
    <MemoryRouter>
      <IncomingRepliedBySection documentId={3} />
    </MemoryRouter>,
  )
  await screen.findByText(/No outgoing documents reply to this document yet\./)
  emptyView.unmount()

  let failOnce = true
  documentServer.use(
    http.get('/api/documents/5/links', () => {
      if (failOnce) {
        failOnce = false
        return new HttpResponse(null, { status: 500 })
      }
      return HttpResponse.json({ repliedTo: [], repliedBy: [] })
    }),
  )
  render(
    <MemoryRouter>
      <IncomingRepliedBySection documentId={5} />
    </MemoryRouter>,
  )
  await screen.findByRole('alert')
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Retry replies' }))
  await screen.findByText(/No outgoing documents reply to this document yet\./)
})
