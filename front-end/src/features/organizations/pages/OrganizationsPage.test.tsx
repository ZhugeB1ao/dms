import { expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderAccountRoute } from '@/test/userFeature.tsx'

it('loads organizations and opens create dialog for admins', async () => {
  const user = userEvent.setup()
  await renderAccountRoute('/admin/organizations', 'admin')
  expect(
    await screen.findByRole('heading', { name: 'Organizations' }),
  ).toBeVisible()
  const table = screen.getByRole('table', { name: 'Organizations table' })
  expect(
    await within(table).findByText('Ministry of Education and Training'),
  ).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: '+ Create organization' }),
  )
  expect(
    await screen.findByRole('dialog', { name: 'Create organization' }),
  ).toBeVisible()
})

it('denies organization management for non-admin users', async () => {
  await renderAccountRoute('/admin/organizations', 'employee')
  expect(await screen.findByRole('heading', { name: /403/ })).toBeVisible()
})
