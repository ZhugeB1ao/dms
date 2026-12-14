import { beforeAll, afterAll, afterEach, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { setupServer } from 'msw/node'
import { http, HttpResponse, delay } from 'msw'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { session, authHttp } from '@/shared/api/http.ts'
import AuthProvider from '@/features/auth/context/AuthProvider.tsx'
import AppRouter from '@/app/router/AppRouter.tsx'
import { canAccess, safeDestination } from '@/app/router/access.ts'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  resetMock()
  session.clear()
})
const renderPage = (path = '/login') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  )

it('keeps the signup demo separate and links back to login', async () => {
  const user = userEvent.setup()
  renderPage('/')
  await user.click(screen.getByRole('button', { name: 'Sign up' }))
  const dialog = await screen.findByRole('dialog', {
    name: 'Create your account',
  })
  expect(within(dialog).getByText(/No account connection yet/)).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Log in' }))
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeVisible()
})

it('ignores a slow login after leaving the login page', async () => {
  server.use(
    http.post('/api/auth/login', async () => {
      await delay(150)
      return HttpResponse.json({
        accessToken: 'late',
        refreshToken: 'late-refresh',
        tokenType: 'Bearer',
      })
    }),
  )
  const user = userEvent.setup()
  function Leave() {
    const navigate = useNavigate()
    return <button onClick={() => navigate('/nowhere')}>Leave</button>
  }
  render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthProvider>
        <AppRouter />
        <Leave />
      </AuthProvider>
    </MemoryRouter>,
  )
  await user.type(screen.getByRole('textbox', { name: 'Username' }), 'employee')
  const loginForm = within(screen.getByRole('region', { name: 'Log in' }))
  await user.type(loginForm.getByLabelText('Password'), 'Demo12345!')
  await user.click(loginForm.getByRole('button', { name: 'Log in' }))
  await user.click(screen.getByRole('button', { name: 'Leave' }))
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(session.token).toBeNull()
})

it('sends a user with a temporary password to Change password', async () => {
  server.use(
    http.get('/api/accounts/me', () =>
      HttpResponse.json({
        id: 3,
        username: 'employee',
        role: 'EMPLOYEE',
        departmentId: 1,
        mustChangePassword: true,
      }),
    ),
  )
  const user = userEvent.setup()
  renderPage('/documents')
  await screen.findByRole('heading', { name: 'Log in' })
  await user.type(screen.getByRole('textbox', { name: 'Username' }), 'employee')
  const loginForm = within(screen.getByRole('region', { name: 'Log in' }))
  await user.type(loginForm.getByLabelText('Password'), 'Demo12345!')
  await user.click(loginForm.getByRole('button', { name: 'Log in' }))
  expect(
    await screen.findByRole('heading', { name: 'Change password' }),
  ).toBeVisible()
})

it('logs Employee in via username + /auth/me with scoped menu and logs out', async () => {
  const user = userEvent.setup()
  renderPage('/admin/users')
  await screen.findByRole('heading', { name: 'Log in' })
  expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Open AI Assistant' })).toBeNull()
  await user.type(screen.getByRole('textbox', { name: 'Username' }), 'employee')
  const loginForm = within(screen.getByRole('region', { name: 'Log in' }))
  await user.type(loginForm.getByLabelText('Password'), 'Demo12345!')
  await user.click(loginForm.getByRole('button', { name: 'Log in' }))
  await screen.findByRole('heading', { name: 'Overview' })
  expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Close sidebar' })).toBeVisible()
  const nav = screen.getByRole('navigation', { name: 'Navigation' })
  expect(within(nav).getByRole('link', { name: 'Documents' })).toBeVisible()
  expect(
    within(nav).getByRole('link', { name: 'OCR & Documents' }),
  ).toBeVisible()
  expect(within(nav).queryByRole('link', { name: 'AI Assistant' })).toBeNull()
  expect(within(nav).queryByRole('link', { name: 'Users' })).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Open AI Assistant' }),
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Log out' }))
  await screen.findByRole('heading', { name: 'Log in' })
  expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Open AI Assistant' })).toBeNull()
})

it('shows 404 for unknown routes', async () => {
  renderPage('/not-found')
  expect(await screen.findByRole('heading', { name: /404/ })).toBeVisible()
})

function NavigationProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output aria-label="Current URL">
        {location.pathname + location.search + location.hash}
      </output>
      <button onClick={() => navigate(-1)}>Test Back</button>
    </>
  )
}

it('redirects Documents to Incoming, keeps query/hash and replaces history', async () => {
  const { data } = await authHttp.post('/auth/login', {
    username: 'admin',
    password: 'Demo12345!',
  })
  session.set(data.accessToken, data.refreshToken)
  render(
    <MemoryRouter
      initialEntries={['/dashboard', '/documents?status=DRAFT&size=20#anchor']}
      initialIndex={1}
    >
      <AuthProvider>
        <NavigationProbe />
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  )
  await screen.findByRole('heading', { name: 'Incoming documents' })
  await screen.findByRole('table')
  const url = new URL(
    screen.getByLabelText('Current URL').textContent!,
    'http://localhost',
  )
  expect(url.pathname).toBe('/documents/incoming')
  expect(url.searchParams.get('status')).toBe('DRAFT')
  expect(url.searchParams.get('size')).toBe('20')
  expect(url.hash).toBe('#anchor')
  await userEvent.click(screen.getByRole('button', { name: 'Test Back' }))
  expect(await screen.findByRole('heading', { name: 'Overview' })).toBeVisible()
})

it('guards the Documents entry for anonymous users', async () => {
  renderPage('/documents')
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeVisible()
})

it.each(['ADMIN', 'MANAGER', 'EMPLOYEE'])(
  'retains document return URLs for %s independently of menu visibility',
  (role) => {
    for (const path of [
      '/documents',
      '/documents/incoming',
      '/documents/outgoing',
      '/documents/internal',
      '/documents/1',
    ]) {
      const destination = `${path}?status=DRAFT#anchor`
      expect(safeDestination(destination, { roles: [role] })).toBe(destination)
      expect(safeDestination(destination, null)).toBe('/dashboard')
      expect(safeDestination(destination, { roles: ['UNKNOWN'] })).toBe(
        '/dashboard',
      )
    }
  },
)

it('denies unknown roles and external return URLs', () => {
  expect(canAccess({ roles: ['UNKNOWN'] }, ['ADMIN'])).toBe(false)
  expect(safeDestination('//evil.test', { roles: ['ADMIN'] })).toBe(
    '/dashboard',
  )
  expect(safeDestination('/approvals', { roles: ['EMPLOYEE'] })).toBe(
    '/dashboard',
  )
  expect(safeDestination('/records?q=test', { roles: ['EMPLOYEE'] })).toBe(
    '/records?q=test',
  )
  expect(
    safeDestination('/documents/3?tab=history', { roles: ['EMPLOYEE'] }),
  ).toBe('/documents/3?tab=history')
  for (const path of [
    '/documents/0',
    '/documents/-1',
    '/documents/3/edit',
    '/documents/abc',
    '/documents/999999999999999999999',
    '/\\evil.test',
  ])
    expect(safeDestination(path, { roles: ['ADMIN'] })).toBe('/dashboard')
  for (const path of [
    '/documents/incoming',
    '/documents/outgoing',
    '/documents/internal',
  ])
    expect(safeDestination(path, { roles: ['ADMIN'] })).toBe(path)
  expect(safeDestination('/records/1?tab=docs', { roles: ['EMPLOYEE'] })).toBe(
    '/records/1?tab=docs',
  )
  expect(safeDestination('/records/1?tab=docs', { roles: ['MANAGER'] })).toBe(
    '/records/1?tab=docs',
  )
  expect(safeDestination('/records/1?tab=docs', { roles: ['ADMIN'] })).toBe(
    '/dashboard',
  )
  for (const path of ['/records/0', '/records/-1', '/records/1/edit'])
    expect(safeDestination(path, { roles: ['EMPLOYEE'] })).toBe('/dashboard')
  for (const path of ['/records', '/tasks'])
    expect(safeDestination(path, { roles: ['ADMIN'] })).toBe('/dashboard')
})

it.each([
  ['employee', '/approvals', /403/],
  ['admin', '/approvals', 'Pending approvals'],
  ['employee', '/admin/users', /403/],
  ['employee', '/admin/departments', /403/],
  ['manager', '/admin/organizations', /403/],
  ['admin', '/admin/departments', 'Departments'],
  ['admin', '/admin/organizations', 'Organizations'],
  ['manager', '/approvals', 'Pending approvals'],
])('guards %s visiting %s', async (username, path, title) => {
  const { data } = await authHttp.post<{
    accessToken: string
    refreshToken: string
  }>('/auth/login', { username, password: 'Demo12345!' })
  session.set(data.accessToken, data.refreshToken)
  renderPage(path)
  expect(await screen.findByRole('heading', { name: title })).toBeVisible()
})
