import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderDocumentRoute } from '@/test/documentFeature.tsx'
import { fillRegistration } from '@/test/incomingFeature.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'

it('runs registration, assignment, acceptance and completion through the same document ID', async () => {
  const user = userEvent.setup()
  const manager = await renderDocumentRoute('/documents/incoming', 'manager')
  await user.click(
    await screen.findByRole('button', { name: '+ Register incoming' }),
  )
  const registration = await fillRegistration(user)
  await user.click(
    registration.getByRole('button', { name: 'Register document' }),
  )
  await screen.findByText('Incoming document registered.')
  await user.click(
    screen.getByRole('link', { name: 'Back to incoming documents' }),
  )
  const registered = await screen.findByRole('link', {
    name: 'Quarterly enrollment request',
  })
  const path = registered.getAttribute('href')!
  const id = Number(path.split('/').at(-1))
  expect(Number.isSafeInteger(id)).toBe(true)
  expect(within(registered.closest('tr')!).getByText('New')).toBeInTheDocument()

  await user.click(registered)
  await user.click(
    await screen.findByRole('button', { name: 'Assign for processing' }),
  )
  const assignment = within(
    await screen.findByRole('dialog', { name: 'Assign for processing' }),
  )
  await assignment.findByRole('option', { name: 'employee' })
  await user.selectOptions(assignment.getByLabelText('Assignee'), '3')
  await user.type(
    assignment.getByLabelText('Instructions'),
    'Collect quarterly figures',
  )
  await user.click(assignment.getByRole('button', { name: 'Assign document' }))
  await screen.findByText('Document assigned for processing.')
  expect(await documentsApi.get(id)).toMatchObject({
    status: 'ASSIGNED',
    assigneeIds: [3],
  })
  manager.unmount()

  const employee = await renderDocumentRoute('/tasks', 'employee')
  const open = await screen.findByRole('link', { name: 'Open task' })
  expect(open).toHaveAttribute('href', path)
  await user.click(open)
  expect(
    await screen.findByText('Collect quarterly figures'),
  ).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Attachments' }))
  expect(await screen.findByText('request.pdf')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Accept task' }))
  await screen.findByText('Task accepted.')
  expect(await documentsApi.get(id)).toMatchObject({ status: 'PROCESSING' })
  await user.click(screen.getByRole('button', { name: 'Complete task' }))
  const completion = within(
    await screen.findByRole('dialog', { name: 'Complete task' }),
  )
  await user.type(
    completion.getByLabelText('Processing result'),
    'Quarterly report saved.',
  )
  await user.click(
    completion.getByRole('button', { name: 'Save and complete' }),
  )
  await screen.findByText('Processing result saved.')
  const history = within(
    await screen.findByRole('list', { name: 'Assignment history' }),
  )
  expect(history.getAllByRole('listitem')).toHaveLength(4)
  expect(history.getByText('Quarterly report saved.')).toBeInTheDocument()
  employee.unmount()

  await renderDocumentRoute('/documents/incoming', 'manager')
  const completed = await screen.findByRole('link', {
    name: 'Quarterly enrollment request',
  })
  expect(completed).toHaveAttribute('href', path)
  expect(
    within(completed.closest('tr')!).getByText('Completed'),
  ).toBeInTheDocument()
  expect(
    await screen.findByRole('link', { name: /Pending approvals\s*0/ }),
  ).toBeInTheDocument()
  await user.click(completed)
  expect(await screen.findByText('Quarterly report saved.')).toBeInTheDocument()
  const events = await documentsApi.history(id)
  expect(
    events.map(({ actorName, incomingAction }) => [actorName, incomingAction]),
  ).toEqual([
    ['manager', 'register'],
    ['manager', 'assign'],
    ['employee', 'accept'],
    ['employee', 'complete'],
  ])
}, 20000)

it('supports registering as Employee, reassigning before completion, and restricting accept/complete to the current assignee', async () => {
  const user = userEvent.setup()
  const registrar = await renderDocumentRoute('/documents/incoming', 'other')
  await user.click(
    await screen.findByRole('button', { name: '+ Register incoming' }),
  )
  const registration = await fillRegistration(user)
  await user.click(
    registration.getByRole('button', { name: 'Register document' }),
  )
  await screen.findByText('Incoming document registered.')
  expect(
    screen.queryByRole('button', { name: 'Assign for processing' }),
  ).toBeNull()
  await user.click(
    screen.getByRole('link', { name: 'Back to incoming documents' }),
  )
  const registeredLink = await screen.findByRole('link', {
    name: 'Quarterly enrollment request',
  })
  const id = Number(registeredLink.getAttribute('href')!.split('/').at(-1))
  registrar.unmount()

  const deptManager = await renderDocumentRoute(`/documents/${id}`, 'staff07')
  await user.click(
    await screen.findByRole('button', { name: 'Assign for processing' }),
  )
  const firstAssign = within(
    await screen.findByRole('dialog', { name: 'Assign for processing' }),
  )
  await firstAssign.findByRole('option', { name: 'other' })
  await user.selectOptions(firstAssign.getByLabelText('Assignee'), '4')
  await user.type(firstAssign.getByLabelText('Instructions'), 'First pass')
  await user.click(firstAssign.getByRole('button', { name: 'Assign document' }))
  await screen.findByText('Document assigned for processing.')
  deptManager.unmount()

  const firstAssignee = await renderDocumentRoute(`/documents/${id}`, 'other')
  await user.click(await screen.findByRole('button', { name: 'Accept task' }))
  await screen.findByText('Task accepted.')
  firstAssignee.unmount()

  const reassignManager = await renderDocumentRoute(
    `/documents/${id}`,
    'staff07',
  )
  await user.click(await screen.findByRole('button', { name: 'Reassign' }))
  const reassignDialog = within(
    await screen.findByRole('dialog', { name: 'Reassign processing' }),
  )
  await reassignDialog.findByRole('option', { name: 'staff03' })
  await user.selectOptions(reassignDialog.getByLabelText('Assignee'), '7')
  await user.type(reassignDialog.getByLabelText('Instructions'), 'Final pass')
  await user.click(
    reassignDialog.getByRole('button', { name: 'Reassign document' }),
  )
  await screen.findByText('Document reassigned for processing.')
  reassignManager.unmount()

  const oldAssignee = await renderDocumentRoute(`/documents/${id}`, 'other')
  await screen.findByRole('heading', { name: 'Quarterly enrollment request' })
  expect(screen.queryByRole('button', { name: 'Accept task' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Complete task' })).toBeNull()
  oldAssignee.unmount()

  await renderDocumentRoute('/tasks', 'staff03')
  await user.click(await screen.findByRole('link', { name: 'Open task' }))
  await user.click(await screen.findByRole('button', { name: 'Accept task' }))
  await screen.findByText('Task accepted.')
  await user.click(await screen.findByRole('button', { name: 'Complete task' }))
  const completion = within(
    await screen.findByRole('dialog', { name: 'Complete task' }),
  )
  await user.type(
    completion.getByLabelText('Processing result'),
    'Done by staff03',
  )
  await user.click(
    completion.getByRole('button', { name: 'Save and complete' }),
  )
  await screen.findByText('Processing result saved.')

  const events = await documentsApi.history(id)
  expect(
    events.map(({ actorName, incomingAction }) => [actorName, incomingAction]),
  ).toEqual([
    ['other', 'register'],
    ['staff07', 'assign'],
    ['other', 'accept'],
    ['staff07', 'assign'],
    ['staff03', 'accept'],
    ['staff03', 'complete'],
  ])
}, 25000)
