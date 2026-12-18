import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'

import { fillRegistration } from '@/test/incomingFeature.ts'

it('registers a received file in NEW and returns to the shared list', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/incoming', 'manager')
  await user.click(
    await screen.findByRole('button', { name: '+ Register incoming' }),
  )
  const modal = await fillRegistration(user)
  expect(modal.getByText('Board of Directors')).toBeInTheDocument()
  await user.click(modal.getByRole('button', { name: 'Register document' }))
  await screen.findByRole('heading', { name: 'Quarterly enrollment request' })
  expect(screen.getByText('Incoming document registered.')).toBeInTheDocument()
  expect(screen.getByText('New')).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Attachments' }))
  expect(await screen.findByText('request.pdf')).toBeInTheDocument()
  await user.click(
    screen.getByRole('link', { name: 'Back to incoming documents' }),
  )
  const row = await screen.findByRole('row', {
    name: /Quarterly enrollment request/,
  })
  expect(within(row).getByText('New')).toBeInTheDocument()
})

it('lets an Employee register an incoming document in their department and view it in NEW', async () => {
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/incoming', 'employee')
  await user.click(
    await screen.findByRole('button', { name: '+ Register incoming' }),
  )
  const modal = await fillRegistration(user)
  expect(modal.getByText(/employee · Employee/)).toBeInTheDocument()
  await user.click(modal.getByRole('button', { name: 'Register document' }))
  await screen.findByRole('heading', { name: 'Quarterly enrollment request' })
  expect(screen.getByText('Incoming document registered.')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Assign for processing' }),
  ).toBeNull()
})
