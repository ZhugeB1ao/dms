import { useCallback } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import { usersApi } from '@/features/users/api/usersApi.ts'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import type { Role } from '@/shared/types/domain.ts'

interface Figure {
  label: string
  to: string
  load: (signal: AbortSignal) => Promise<number>
}

const count = (params: Record<string, string>) => (signal: AbortSignal) =>
  documentsApi
    .search({ ...params, sort: 'createdAt', page: 0, size: 10 }, signal)
    .then((data) => data.totalElements)
const tasks = (status: string) => (signal: AbortSignal) =>
  incomingDocumentsApi
    .listMyTasks({ status, page: 0, size: 10 }, signal)
    .then((data) => data.totalElements)

const pendingApprovals: Figure = {
  label: 'Pending approvals',
  to: '/documents/pending-approvals',
  load: (signal) =>
    documentWorkflowApi
      .pending({ page: 0, size: 10 }, signal)
      .then((data) => data.pendingCount),
}
const overdue: Figure = {
  label: 'Overdue incoming',
  to: '/documents/incoming?overdueOnly=true',
  load: count({ direction: 'INCOMING', overdueOnly: 'true' }),
}

const figures: Record<Role, Figure[]> = {
  EMPLOYEE: [
    {
      label: 'New tasks',
      to: '/tasks?status=ASSIGNED',
      load: tasks('ASSIGNED'),
    },
    {
      label: 'Tasks in progress',
      to: '/tasks?status=PROCESSING',
      load: tasks('PROCESSING'),
    },
    {
      label: 'My drafts',
      to: '/search?status=DRAFT',
      load: count({ status: 'DRAFT' }),
    },
  ],
  MANAGER: [
    pendingApprovals,
    {
      label: 'Incoming to assign',
      to: '/documents/incoming?status=NEW',
      load: count({ direction: 'INCOMING', status: 'NEW' }),
    },
    overdue,
  ],
  ADMIN: [
    { label: 'All documents', to: '/search', load: count({}) },
    pendingApprovals,
    overdue,
    {
      label: 'Accounts',
      to: '/admin/users',
      load: (signal) =>
        usersApi
          .list({ page: 0, size: 10 }, signal)
          .then((data) => data.totalElements),
    },
    {
      label: 'Departments',
      to: '/admin/departments',
      load: (signal) =>
        departmentApi.listActive(signal).then((data) => data.length),
    },
  ],
}

function Card({ label, to, load }: Figure) {
  const { data, loading, error, retry } = useFetch(
    useCallback((signal: AbortSignal) => load(signal), [load]),
  )
  if (error !== undefined)
    return (
      <p role="alert" className="rounded-xl border border-red-900 p-5">
        {label} is unavailable.{' '}
        <Button onClick={retry}>Retry {label.toLowerCase()}</Button>
      </p>
    )
  return (
    <Link
      to={to}
      aria-label={loading ? `${label}: loading` : `${label}: ${data}`}
      className="rounded-xl border border-neutral-800 p-5 hover:bg-[#1e1e1e]/40"
    >
      <span className="block text-sm text-neutral-400">{label}</span>
      <span className="mt-2 block text-3xl">{loading ? '…' : data}</span>
    </Link>
  )
}

export default function DashboardPage() {
  const { user } = useAuth()
  const shown = new Map(
    (user?.roles ?? [])
      .flatMap((role) => figures[role])
      .map((figure) => [figure.label, figure]),
  )
  return (
    <section className="min-w-0 p-6 sm:p-10">
      <h1 className="mt-3 text-3xl">Overview</h1>
      <p className="mb-6 mt-2 text-neutral-400">
        What needs your attention, {user?.displayName ?? user?.username}.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[...shown.values()].map((figure) => (
          <Card key={figure.label} {...figure} />
        ))}
      </div>
    </section>
  )
}
