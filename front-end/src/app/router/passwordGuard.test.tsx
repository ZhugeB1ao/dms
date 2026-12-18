import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import { session } from '@/shared/api/http.ts'
import AuthProvider from '@/features/auth/context/AuthProvider.tsx'
import AppRouter from '@/app/router/AppRouter.tsx'

const server = setupServer(
  http.post('/api/auth/refresh', () =>
    HttpResponse.json({ accessToken: 'a', refreshToken: 'r' }),
  ),
  // The gateway answers 403 to everything else until the password is changed.
  http.get('/api/accounts/me', () =>
    HttpResponse.json({
      id: 5,
      username: 'newcomer',
      role: 'EMPLOYEE',
      departmentId: 1,
      mustChangePassword: true,
    }),
  ),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  session.clear()
  server.resetHandlers()
})

it('sends a user with a temporary password to the change page and hides main navigation', async () => {
  session.set(null, 'r')
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  )
  expect(
    await screen.findByRole('heading', { name: 'Change password' }),
  ).toBeVisible()
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.queryByRole('search')).toBeNull()
  expect(
    screen.queryByRole('button', { name: /Open AI Assistant/i }),
  ).toBeNull()
  expect(screen.queryByRole('link', { name: /Back to log in/i })).toBeNull()
  expect(screen.getByRole('button', { name: /Log out/i })).toBeVisible()
})

it('redirects to /dashboard rather than /change-password after changing password and logging back in', async () => {
  const user = userEvent.setup()
  server.use(
    http.post(
      '/api/accounts/me/change-password',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.post(
      '/api/auth/logout',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.post('/api/auth/login', () =>
      HttpResponse.json({
        accessToken: 'a2',
        refreshToken: 'r2',
        user: {
          id: 5,
          username: 'newcomer',
          role: 'EMPLOYEE',
          departmentId: 1,
          mustChangePassword: false,
        },
      }),
    ),
    http.get('/api/documents/incoming/my-tasks', () =>
      HttpResponse.json({
        content: [],
        page: 0,
        size: 10,
        totalElements: 0,
        totalPages: 0,
      }),
    ),
    http.get('/api/departments/active', () => HttpResponse.json([])),
  )
  session.set(null, 'r')
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  )
  expect(
    await screen.findByRole('heading', { name: 'Change password' }),
  ).toBeVisible()
  await user.type(screen.getByLabelText('Current password'), 'ResetTmp@123')
  await user.type(screen.getByLabelText('New password'), 'NewPass@1234')
  await user.type(screen.getByLabelText('Confirm password'), 'NewPass@1234')
  await user.click(screen.getByRole('button', { name: 'Change password' }))

  expect(
    await screen.findByText(
      'Password changed successfully. Please log in again.',
    ),
  ).toBeVisible()

  await user.type(screen.getByLabelText('Username'), 'newcomer')
  await user.type(screen.getByLabelText('Password'), 'NewPass@1234')
  await user.click(screen.getByRole('button', { name: 'Log in' }))

  expect(await screen.findByRole('heading', { name: 'Overview' })).toBeVisible()
  expect(screen.queryByRole('heading', { name: 'Change password' })).toBeNull()
})
