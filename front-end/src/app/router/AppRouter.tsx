import { lazy, type ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import AccountPage from '@/features/auth/pages/AccountPage.tsx'
import ProfilePage from '@/features/users/pages/ProfilePage.tsx'
import DashboardPage from '@/features/dashboard/pages/DashboardPage.tsx'
import DocumentsPage from '@/features/documents/pages/DocumentsPage.tsx'
import PendingApprovalsPage from '@/features/documents/pages/PendingApprovalsPage.tsx'
import DocumentDetailPage from '@/features/documents/pages/DocumentDetailPage.tsx'
import MyTasksPage from '@/features/documents/pages/MyTasksPage.tsx'
import AppLayout from '@/layouts/AppLayout/AppLayout.tsx'
import ForbiddenPage from '@/pages/ForbiddenPage.tsx'
import NotFoundPage from '@/pages/NotFoundPage.tsx'
import type { Role } from '@/shared/types/domain.ts'
import { routes, canAccess } from '@/app/router/access.ts'

const TemplatesPage = lazy(
  () => import('@/features/documents/pages/TemplatesPage.tsx'),
)
const ApprovalFlowsPage = lazy(
  () => import('@/features/documents/pages/ApprovalFlowsPage.tsx'),
)
const UsersPage = lazy(() => import('@/features/users/pages/UsersPage.tsx'))
const FilesPage = lazy(() => import('@/features/files/pages/FilesPage.tsx'))
const CategoriesPage = lazy(
  () => import('@/features/categories/pages/CategoriesPage.tsx'),
)
const DepartmentsPage = lazy(
  () => import('@/features/departments/pages/DepartmentsPage.tsx'),
)
const OrganizationsPage = lazy(
  () => import('@/features/organizations/pages/OrganizationsPage.tsx'),
)
const OcrPage = lazy(() => import('@/features/ocr/pages/OcrPage.tsx'))
const DocumentSearchPage = lazy(
  () => import('@/features/documents/pages/DocumentSearchPage.tsx'),
)
const DossiersPage = lazy(
  () => import('@/features/dossiers/pages/DossiersPage.tsx'),
)
const DossierDetailPage = lazy(
  () => import('@/features/dossiers/pages/DossierDetailPage.tsx'),
)

const routeElements: Record<string, () => ReactNode> = {
  '/dashboard': () => <DashboardPage />,
  '/templates': () => <TemplatesPage />,
  '/search': () => <DocumentSearchPage />,
  '/documents/incoming': () => <DocumentsPage direction="INCOMING" />,
  '/documents/outgoing': () => <DocumentsPage direction="OUTGOING" />,
  '/documents/internal': () => <DocumentsPage direction="INTERNAL" />,
  '/documents/pending-approvals': () => <PendingApprovalsPage />,
  '/records': () => <DossiersPage />,
  '/ocr': () => <OcrPage />,
  '/tasks': () => <MyTasksPage />,
  '/change-password': () => <AccountPage key="change" mode="change" />,
  '/profile': () => <ProfilePage />,
  '/admin/approval-flows': () => <ApprovalFlowsPage />,
  '/admin/users': () => <UsersPage />,
  '/admin/files': () => <FilesPage />,
  '/admin/departments': () => <DepartmentsPage />,
  '/admin/organizations': () => <OrganizationsPage />,
  '/admin/categories': () => <CategoriesPage />,
}

function renderRoute(path: string, search: string, hash: string): ReactNode {
  if (path === '/documents')
    return (
      <Navigate
        replace
        to={{ pathname: '/documents/incoming', search, hash }}
      />
    )
  if (path === '/approvals')
    return (
      <Navigate
        replace
        to={{ pathname: '/documents/pending-approvals', search }}
      />
    )
  return routeElements[path]?.() ?? <NotFoundPage />
}

function Guard({ roles }: { roles: Role[] }) {
  const auth = useAuth()
  const location = useLocation()
  if (auth.status === 'loading')
    return (
      <p className="p-8" role="status">
        Restoring your session…
      </p>
    )
  if (auth.status === 'error')
    return (
      <div className="p-8" role="alert">
        Unable to restore your session.{' '}
        <button className="text-link" onClick={auth.retryBootstrap}>
          Try again
        </button>
      </div>
    )
  if (!auth.user)
    return (
      <Navigate
        replace
        to="/login"
        state={{
          ...(auth.sessionNotice !== 'passwordChanged' &&
          location.pathname !== '/change-password'
            ? { from: location.pathname + location.search + location.hash }
            : {}),
          notice: auth.sessionNotice,
        }}
      />
    )
  // The gateway refuses every other call while the password is temporary.
  if (auth.user.mustChangePassword && location.pathname !== '/change-password')
    return <Navigate replace to="/change-password" />
  if (!canAccess(auth.user, roles)) return <Navigate replace to="/403" />
  return <Outlet />
}

export default function AppRouter() {
  const location = useLocation()
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate replace to="/dashboard" />} />
        <Route
          path="login"
          element={<AccountPage key="login" mode="login" />}
        />
        <Route
          path="forgot-password"
          element={<AccountPage key="forgot" mode="forgot" />}
        />
        {routes.map((route) => (
          <Route key={route.path} element={<Guard roles={route.roles} />}>
            <Route
              path={route.path}
              element={renderRoute(route.path, location.search, location.hash)}
            />
          </Route>
        ))}
        <Route element={<Guard roles={['ADMIN', 'MANAGER', 'EMPLOYEE']} />}>
          <Route path="/documents/:id" element={<DocumentDetailPage />} />
        </Route>
        <Route element={<Guard roles={['MANAGER', 'EMPLOYEE']} />}>
          <Route path="/records/:id" element={<DossierDetailPage />} />
        </Route>
        <Route path="403" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
