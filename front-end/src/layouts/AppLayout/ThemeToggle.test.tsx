import { afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import Header from './Header.tsx'

function renderHeader() {
  render(
    <MemoryRouter>
      <Header
        sidebarOpen
        onToggleSidebar={vi.fn()}
        onAuth={vi.fn()}
        user={null}
        onLogout={vi.fn()}
      />
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  delete document.documentElement.dataset.theme
  localStorage.removeItem('dms.theme')
})

it('switches both ways by keyboard before sign-in', async () => {
  const user = userEvent.setup()
  renderHeader()
  const button = screen.getByRole('button', { name: 'Switch to light mode' })
  button.focus()
  await user.keyboard('{Enter}')
  expect(document.documentElement).toHaveAttribute('data-theme', 'light')
  expect(localStorage.getItem('dms.theme')).toBe('light')
  expect(button).toHaveAccessibleName('Switch to dark mode')
  expect(button).toHaveFocus()
  await user.keyboard(' ')
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
  expect(localStorage.getItem('dms.theme')).toBe('dark')
})

it('reflects the light theme restored before React mounts', () => {
  document.documentElement.dataset.theme = 'light'
  renderHeader()
  expect(
    screen.getByRole('button', { name: 'Switch to dark mode' }),
  ).toBeVisible()
})

it('still changes the visible theme when the browser rejects writes', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage disabled', 'SecurityError')
  })
  renderHeader()
  await userEvent.click(
    screen.getByRole('button', { name: 'Switch to light mode' }),
  )
  expect(document.documentElement).toHaveAttribute('data-theme', 'light')
  expect(
    screen.getByRole('button', { name: 'Switch to dark mode' }),
  ).toBeVisible()
})
