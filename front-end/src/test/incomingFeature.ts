import { fireEvent, screen, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'

export async function fillRegistration(
  user: ReturnType<typeof userEvent.setup>,
) {
  const modal = within(
    await screen.findByRole('dialog', { name: 'Register incoming document' }),
  )
  await modal.findByRole('option', { name: 'Decision' })
  await user.type(
    modal.getByLabelText('Original document number'),
    '123/SGDĐT-VP',
  )
  await user.selectOptions(modal.getByLabelText('Sending organization'), '1')
  fireEvent.change(modal.getByLabelText('Received date'), {
    target: { value: '2026-11-30' },
  })
  fireEvent.change(modal.getByLabelText('Processing deadline'), {
    target: { value: '2026-12-04T17:00' },
  })
  await user.type(
    modal.getByLabelText('Summary'),
    'Quarterly enrollment request',
  )
  await user.selectOptions(modal.getByLabelText('Document type'), '1')
  await user.selectOptions(modal.getByLabelText('Urgency'), '4')
  await user.selectOptions(modal.getByLabelText('Confidentiality'), '7')
  await user.upload(
    modal.getByLabelText('Attachment'),
    new File(['%PDF-1.4'], 'request.pdf', { type: 'application/pdf' }),
  )
  return modal
}
