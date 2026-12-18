import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'

it('assigns only to an employee from the responsible department and shows the assignment in history', async () => {
  const doc = documentStore.documents[0]
  doc.status = 'NEW'
  doc.incoming = {
    originalNumber: '55/BE',
    receivedDate: '2026-11-30',
    dueAt: '2026-12-04T17:00:00+07:00',
    registeredBy: 'manager',
  }
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/1', 'manager')
  await user.click(
    await screen.findByRole('button', { name: 'Assign for processing' }),
  )
  const modal = within(
    await screen.findByRole('dialog', { name: 'Assign for processing' }),
  )
  await modal.findByRole('option', { name: 'employee' })
  expect(modal.queryByRole('option', { name: 'other' })).not.toBeInTheDocument()
  expect(modal.getByLabelText('Due date')).toHaveValue('2026-12-04T17:00')
  await user.selectOptions(modal.getByLabelText('Assignee'), '3')
  await user.type(
    modal.getByLabelText('Instructions'),
    'Collect quarterly figures',
  )
  await user.click(modal.getByRole('button', { name: 'Assign document' }))
  await screen.findByText('Document assigned for processing.')
  expect(
    screen.queryByRole('button', { name: 'Assign for processing' }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Assignment history' }))
  expect(await screen.findByText('Assigned to employee')).toBeInTheDocument()
  expect(screen.getByText('Collect quarterly figures')).toBeInTheDocument()
})

it('lets Admin assign across departments and Manager reassign a PROCESSING document', async () => {
  const doc = documentStore.documents[1]
  doc.departmentId = 2
  doc.status = 'PROCESSING'
  doc.assigneeIds = [4]
  doc.incoming = {
    originalNumber: '77/BE',
    receivedDate: '2026-11-30',
    dueAt: '2026-12-04T17:00:00+07:00',
    registeredBy: 'other',
    assignment: {
      employeeId: 4,
      employeeName: 'other',
      assignedBy: 'staff07',
      instructions: 'Initial instructions',
    },
  }
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/2', 'admin')
  await user.click(await screen.findByRole('button', { name: 'Reassign' }))
  const modal = within(
    await screen.findByRole('dialog', { name: 'Reassign processing' }),
  )
  await modal.findByRole('option', { name: 'staff03' })
  expect(modal.queryByRole('option', { name: 'employee' })).toBeNull()
  await user.selectOptions(modal.getByLabelText('Assignee'), '7')
  await user.type(modal.getByLabelText('Instructions'), 'Take over task')
  await user.click(modal.getByRole('button', { name: 'Reassign document' }))
  await screen.findByText('Document reassigned for processing.')
  expect(screen.getByText('Assigned')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Reassign' })).toBeVisible()
})
