import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderAccountRoute } from '@/test/userFeature.tsx'

it('loads department tree and opens create dialog for admins', async () => {
  const user = userEvent.setup()
  await renderAccountRoute('/admin/departments', 'admin')
  expect(
    await screen.findByRole('heading', { name: 'Departments' }),
  ).toBeVisible()
  const table = screen.getByRole('table', { name: 'Departments table' })
  expect(await within(table).findByText('Board of Directors')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '+ Create department' }))
  expect(
    await screen.findByRole('dialog', { name: 'Create department' }),
  ).toBeVisible()
})

it('denies department management for non-admin users', async () => {
  await renderAccountRoute('/admin/departments', 'manager')
  expect(await screen.findByRole('heading', { name: /403/ })).toBeVisible()
})
