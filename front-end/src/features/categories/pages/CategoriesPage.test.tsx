import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderAccountRoute } from '@/test/userFeature.tsx'

it('loads categories and filters rows for admins', async () => {
  const user = userEvent.setup()
  await renderAccountRoute('/admin/categories', 'admin')
  expect(
    await screen.findByRole('heading', { name: 'Categories' }),
  ).toBeVisible()
  const table = screen.getByRole('table', { name: 'Categories table' })
  expect(await within(table).findByText('Decision')).toBeVisible()
  await user.type(
    screen.getByRole('searchbox', { name: 'Search categories' }),
    'Urgent',
  )
  expect(within(table).getByText('Urgent')).toBeVisible()
  expect(within(table).queryByText('Decision')).toBeNull()
})

it('denies category management for non-admin users', async () => {
  await renderAccountRoute('/admin/categories', 'employee')
  expect(await screen.findByRole('heading', { name: /403/ })).toBeVisible()
})
