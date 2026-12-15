import TemplatesPage from '@/features/documents/pages/TemplatesPage.tsx'
import ApprovalFlowsPage from '@/features/documents/pages/ApprovalFlowsPage.tsx'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import AccountPage from '@/features/auth/pages/AccountPage.tsx'
import UsersPage from '@/features/users/pages/UsersPage.tsx'
import ProfilePage from '@/features/users/pages/ProfilePage.tsx'
import CategoriesPage from '@/features/categories/pages/CategoriesPage.tsx'
import DepartmentsPage from '@/features/departments/pages/DepartmentsPage.tsx'
import OrganizationsPage from '@/features/organizations/pages/OrganizationsPage.tsx'
import OcrPage from '@/features/ocr/pages/OcrPage.tsx'
import FilesPage from '@/features/files/pages/FilesPage.tsx'
import DashboardPage from '@/features/dashboard/pages/DashboardPage.tsx'
import DocumentsPage from '@/features/documents/pages/DocumentsPage.tsx'
import PendingApprovalsPage from '@/features/documents/pages/PendingApprovalsPage.tsx'
import DocumentDetailPage from '@/features/documents/pages/DocumentDetailPage.tsx'
import MyTasksPage from '@/features/documents/pages/MyTasksPage.tsx'
import DocumentSearchPage from '@/features/documents/pages/DocumentSearchPage.tsx'
import DossiersPage from '@/features/dossiers/pages/DossiersPage.tsx'
import DossierDetailPage from '@/features/dossiers/pages/DossierDetailPage.tsx'
import type { DocumentDirection } from '@/features/documents/types.ts'
import AppLayout from '@/layouts/AppLayout/AppLayout.tsx'
import Workspace from '@/pages/Workspace.tsx'
import ForbiddenPage from '@/pages/ForbiddenPage.tsx'
import NotFoundPage from '@/pages/NotFoundPage.tsx'
import type { Role } from '@/shared/types/domain.ts'
import { routes, canAccess } from '@/app/router/access.ts'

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
          from: location.pathname + location.search + location.hash,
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
              element={
                route.path === '/documents' ? (
                  <Navigate
                    replace
                    to={{
                      pathname: '/documents/incoming',
                      search: location.search,
                      hash: location.hash,
                    }}
                  />
                ) : route.path === '/approvals' ? (
                  <Navigate
                    replace
                    to={{
                      pathname: '/documents/pending-approvals',
                      search: location.search,
                    }}
                  />
                ) : route.path === '/documents/pending-approvals' ? (
                  <PendingApprovalsPage />
                ) : route.path.startsWith('/documents/') ? (
                  <DocumentsPage
                    direction={
                      route.path
                        .split('/')[2]
                        .toUpperCase() as DocumentDirection
                    }
                  />
                ) : route.path === '/templates' ? (
                  <TemplatesPage />
                ) : route.path === '/search' ? (
                  <DocumentSearchPage />
                ) : route.path === '/dashboard' ? (
                  <DashboardPage />
                ) : route.path === '/tasks' ? (
                  <MyTasksPage />
                ) : route.path === '/change-password' ? (
                  <AccountPage key="change" mode="change" />
                ) : route.path === '/admin/departments' ? (
                  <DepartmentsPage />
                ) : route.path === '/admin/organizations' ? (
                  <OrganizationsPage />
                ) : route.path === '/admin/approval-flows' ? (
                  <ApprovalFlowsPage />
                ) : route.path === '/admin/users' ? (
                  <UsersPage />
                ) : route.path === '/admin/files' ? (
                  <FilesPage />
                ) : route.path === '/profile' ? (
                  <ProfilePage />
                ) : route.path === '/admin/categories' ? (
                  <CategoriesPage />
                ) : route.path === '/records' ? (
                  <DossiersPage />
                ) : route.path === '/ocr' ? (
                  <OcrPage />
                ) : (
                  <Workspace title={route.label} />
                )
              }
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
