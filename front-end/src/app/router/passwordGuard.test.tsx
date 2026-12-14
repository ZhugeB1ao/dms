import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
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
afterEach(() => session.clear())

it('sends a user with a temporary password to the change page', async () => {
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
})
