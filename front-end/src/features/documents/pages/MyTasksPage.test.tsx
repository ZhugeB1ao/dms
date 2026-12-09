import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'

it('opens an assigned document without accepting and completes only with a result', async () => {
  const doc = documentStore.documents[0]
  doc.status = 'ASSIGNED'
  doc.incoming = {
    originalNumber: '55/BE',
    receivedDate: '2026-11-30',
    dueAt: '2026-12-04T17:00:00+07:00',
    registeredBy: 'manager',
    assignment: {
      employeeId: 3,
      employeeName: 'employee',
      assignedBy: 'manager',
      instructions: 'Collect figures',
    },
  }
  const user = userEvent.setup()
  await renderDocumentRoute('/tasks?status=ASSIGNED&size=20&page=0', 'employee')
  await user.click(await screen.findByRole('link', { name: 'Open task' }))
  expect(await screen.findByText('Collect figures')).toBeInTheDocument()
  expect(doc.status).toBe('ASSIGNED')
  expect(
    screen.getByRole('link', { name: 'Back to My tasks' }),
  ).toHaveAttribute('href', '/tasks?status=ASSIGNED&size=20&page=0')
  await user.dblClick(screen.getByRole('button', { name: 'Accept task' }))
  await screen.findByText('Task accepted.')
  expect(doc.version).toBe(2)

  await user.click(screen.getByRole('button', { name: 'Complete task' }))
  let dialog = within(
    await screen.findByRole('dialog', { name: 'Complete task' }),
  )
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(doc.status).toBe('PROCESSING')
  await user.click(screen.getByRole('button', { name: 'Complete task' }))
  dialog = within(await screen.findByRole('dialog', { name: 'Complete task' }))
  await user.type(dialog.getByLabelText('Processing result'), '   ')
  await user.click(dialog.getByRole('button', { name: 'Save and complete' }))
  expect(dialog.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
  expect(doc.status).toBe('PROCESSING')
  await user.type(dialog.getByLabelText('Processing result'), 'Saved report')
  await user.click(dialog.getByRole('button', { name: 'Save and complete' }))
  expect(
    await screen.findByText('Processing result saved.'),
  ).toBeInTheDocument()
  expect(await screen.findByText('Saved report')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Complete task' }),
  ).not.toBeInTheDocument()
  expect(doc.status).toBe('COMPLETED')
})
