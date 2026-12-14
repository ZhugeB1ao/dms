import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { approvalFlows } from '@/mocks/approvalFlowHandlers.ts'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'

async function openFlows(docType = 'Decision') {
  await renderDocumentRoute('/admin/approval-flows', 'admin')
  const user = userEvent.setup()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Document type' }),
    docType,
  )
  await screen.findByRole('button', { name: 'Add level' })
  return user
}
const approver = (level: number) =>
  screen.getByRole('combobox', { name: `Level ${level} approver` })
const approverType = (level: number) =>
  screen.getByRole('combobox', { name: `Level ${level} approver type` })

it('adds, reorders, saves and removes approval levels', async () => {
  const user = await openFlows()
  expect(screen.getByText(/single-level approval now/)).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Add level' }))
  await user.selectOptions(approver(1), 'Board of Directors')
  await user.click(screen.getByRole('button', { name: 'Add level' }))
  await user.selectOptions(approverType(2), 'Specific person')
  await user.selectOptions(approver(2), 'admin (Admin)')
  await user.click(screen.getByRole('button', { name: 'Move level 2 up' }))
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  expect(await screen.findByText('Approval flow saved.')).toBeVisible()
  expect(approvalFlows.get(1)).toEqual([{ userId: 1 }, { departmentId: 1 }])

  // another type keeps its own levels; coming back shows the saved order
  const type = screen.getByRole('combobox', { name: 'Document type' })
  await user.selectOptions(type, 'Notice')
  await screen.findByText(/single-level approval now/)
  await user.selectOptions(type, 'Decision')
  expect(
    await screen.findByRole('combobox', { name: 'Level 1 approver' }),
  ).toHaveValue('1')
  expect(approverType(1)).toHaveValue('user')

  await user.click(screen.getByRole('button', { name: 'Remove level 2' }))
  await user.click(screen.getByRole('button', { name: 'Remove level 1' }))
  await user.click(
    screen.getByRole('button', { name: 'Save as single-level approval' }),
  )
  expect(
    await screen.findByText('This type now uses single-level approval.'),
  ).toBeVisible()
  expect(approvalFlows.has(1)).toBe(false)
})

it('points out levels nobody can approve, and shows server errors', async () => {
  // a deactivated account that is still configured
  approvalFlows.set(1, [{ userId: 5 }])
  const user = await openFlows()
  expect(
    await screen.findByText(/no longer approve/, { selector: 'p' }),
  ).toBeVisible()

  await user.selectOptions(approverType(1), 'Department managers')
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  expect(screen.getByText('Choose who approves this level.')).toBeVisible()

  await user.selectOptions(
    approver(1),
    'Planning and Finance Office (no active Manager)',
  )
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  expect(
    screen.getByText('This department has no active Manager.'),
  ).toBeVisible()
  expect(approvalFlows.get(1)).toEqual([{ userId: 5 }])

  documentServer.use(
    http.put('/api/documents/approval-flows/:id', () =>
      HttpResponse.json(
        { message: 'departmentId 1 has no active Manager' },
        { status: 400 },
      ),
    ),
  )
  await user.selectOptions(approver(1), 'Board of Directors')
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'departmentId 1 has no active Manager',
  )
})

it('is for admins only', async () => {
  await renderDocumentRoute('/admin/approval-flows', 'manager')
  expect(await screen.findByText(/Access denied/)).toBeVisible()
})

it('walks a document through two levels', async () => {
  approvalFlows.set(1, [{ departmentId: 1 }, { userId: 1 }])
  const user = userEvent.setup()
  let view = await renderDocumentRoute('/documents/31', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Submit for approval',
  })
  expect(
    await within(dialog).findByText(/2 approval levels/),
  ).toHaveTextContent('manager')
  expect(within(dialog).queryByRole('combobox')).toBeNull()
  await user.click(
    within(dialog).getByRole('button', { name: 'Submit for approval' }),
  )
  await screen.findByText('Document submitted for approval.')
  const field = (label: string) => screen.getByText(label).nextSibling
  expect(field('Approval level')).toHaveTextContent('1')
  view.unmount()

  view = await renderDocumentRoute('/documents/31', 'manager')
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  await screen.findByText('Document approved.')
  expect(field('Approval level')).toHaveTextContent('2')
  expect(field('Reviewer')).toHaveTextContent('admin')
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  view.unmount()

  await renderDocumentRoute('/documents/31', 'admin')
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(await screen.findByText('Document published.')).toBeVisible()
  expect(screen.queryByText('Approval level')).toBeNull()
})

it('tells an approver from elsewhere when the document moves on', async () => {
  // staff07 manages department 2; document 31 belongs to department 1
  approvalFlows.set(1, [{ userId: 11 }, { userId: 1 }])
  const user = userEvent.setup()
  const view = await renderDocumentRoute('/documents/31', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Submit for approval',
  })
  await within(dialog).findByText(/2 approval levels/)
  await user.click(
    within(dialog).getByRole('button', { name: 'Submit for approval' }),
  )
  await screen.findByText('Document submitted for approval.')
  view.unmount()

  await renderDocumentRoute('/documents/31', 'staff07')
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(
    await screen.findByText('Approved. The next level has the document now.'),
  ).toBeVisible()
})
