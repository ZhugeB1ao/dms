import {
  canLoadApprovalInbox,
  inboxUnavailable,
} from '@/features/documents/api/approvalInbox.ts'
import { useCallback } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import {
  canRegisterIncoming,
  canUseApprovalInbox,
  incomingSourceStatus,
} from '@/features/documents/permissions.ts'
import { usersApi } from '@/features/users/api/usersApi.ts'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import type { User } from '@/shared/types/domain.ts'

interface Metric {
  value: number
  detail?: string
}

// Every figure is a total from an API the role may already call, so it matches
// the list its card opens. size=10 is the smallest page the APIs accept.
const firstPage = { page: 0, size: 10 } as const

const withSplit = (total: number, active: number): Metric => ({
  value: total,
  detail: `${active} active · ${total - active} inactive`,
})

const loadTasks = (status: string) => (signal: AbortSignal) =>
  incomingDocumentsApi
    .listMyTasks({ ...firstPage, status }, signal)
    .then((data) => ({ value: data.totalElements }))
const loadAssigned = loadTasks('ASSIGNED')
const loadProcessing = loadTasks('PROCESSING')

const loadAccounts = async (signal: AbortSignal) => {
  const [all, active] = await Promise.all([
    usersApi.list(firstPage, signal),
    usersApi.list({ ...firstPage, active: true }, signal),
  ])
  return withSplit(all.totalElements, active.totalElements)
}

const loadDepartments = (signal: AbortSignal) =>
  departmentApi
    .listTree(signal)
    .then((items) =>
      withSplit(items.length, items.filter((item) => item.isActive).length),
    )

export default function DashboardPage() {
  const { user } = useAuth()
  return user ? (
    <Overview key={`${user.id}-${user.departmentId}`} user={user} />
  ) : null
}

function Overview({ user }: { user: User }) {
  const { departmentId } = user
  const loadPending = useCallback(
    async (signal: AbortSignal) => ({
      value: await documentWorkflowApi.pendingCount(user, signal),
    }),
    [user],
  )
  const isAdmin = user.roles.includes('ADMIN')
  const loadDepartmentName = useCallback(
    async (signal: AbortSignal) => {
      if (isAdmin || !departmentId) return undefined
      const items = await departmentApi.listActive(signal)
      return items.find((item) => item.id === Number(departmentId))?.name
    },
    [isAdmin, departmentId],
  )
  // The name is only a caption; the page works without it.
  const departmentName = useFetch(loadDepartmentName).data
  const loadAwaiting = useCallback(
    (signal: AbortSignal) =>
      documentsApi
        .list(
          {
            ...firstPage,
            direction: 'INCOMING',
            status: incomingSourceStatus.assign,
            departmentId: Number(departmentId),
          },
          signal,
        )
        .then((data) => ({ value: data.totalElements })),
    [departmentId],
  )
  const subtitle = isAdmin ? 'System administration' : departmentName

  return (
    <section className="min-w-0 p-6 sm:p-10">
      <h1 className="mt-3 text-3xl">Overview</h1>
      {subtitle && <p className="mt-2 text-neutral-400">{subtitle}</p>}
      {user.roles.includes('MANAGER') && !departmentId && (
        <p className="mt-4 text-amber-200">
          You are not assigned to a department, so incoming documents awaiting
          assignment cannot be counted. Contact an administrator.
        </p>
      )}
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {canUseApprovalInbox(user) && !canLoadApprovalInbox() && (
          <section
            className="rounded-xl border border-stroke p-5"
            aria-label="Pending approvals"
          >
            <h2 className="font-medium">Pending approvals</h2>
            <p role="status" className="mt-3 text-sm text-neutral-400">
              {inboxUnavailable}
            </p>
          </section>
        )}
        {canUseApprovalInbox(user) && canLoadApprovalInbox() && (
          <MetricCard
            title="Pending approvals"
            accent="text-amber-200"
            load={loadPending}
            description="Documents waiting for your review"
            action="Review approvals"
            to="/documents/pending-approvals"
          />
        )}
        {canRegisterIncoming(user) && (
          <MetricCard
            title="Awaiting assignment"
            accent="text-sky-200"
            load={loadAwaiting}
            description="New incoming documents in your department"
            action="Assign incoming"
            to={`/documents/incoming?status=${incomingSourceStatus.assign}&departmentId=${departmentId}`}
          />
        )}
        {user.roles.includes('EMPLOYEE') && (
          <>
            <MetricCard
              title="Assigned"
              accent="text-violet-300"
              load={loadAssigned}
              description="Tasks ready for you to accept"
              action="View assigned tasks"
              to="/tasks?status=ASSIGNED"
            />
            <MetricCard
              title="In progress"
              accent="text-amber-200"
              load={loadProcessing}
              description="Tasks you are currently processing"
              action="View in-progress tasks"
              to="/tasks?status=PROCESSING"
            />
          </>
        )}
        {isAdmin && (
          <>
            <MetricCard
              title="Accounts"
              accent="text-emerald-300"
              load={loadAccounts}
              action="Manage accounts"
              to="/admin/users"
            />
            <MetricCard
              title="Departments"
              accent="text-sky-200"
              load={loadDepartments}
              action="View departments"
              to="/admin/departments"
            />
          </>
        )}
      </div>
    </section>
  )
}

/** Loads its own figure, so one failing source does not blank the others. */
function MetricCard({
  title,
  accent,
  load,
  description,
  action,
  to,
}: {
  title: string
  accent: string
  load: (signal: AbortSignal) => Promise<Metric>
  description?: string
  action: string
  to: string
}) {
  const { data, loading, error, retry } = useFetch(load)

  return (
    <section
      aria-label={title}
      className="flex flex-col items-start gap-2 rounded-xl border border-stroke bg-sidebar p-5"
    >
      <h2 className={`text-sm font-semibold ${accent}`}>{title}</h2>
      {loading ? (
        <p role="status" className="text-sm text-neutral-400">
          Loading…
        </p>
      ) : error !== undefined ? (
        <p role="alert" className="text-sm">
          Unable to load this figure. <Button onClick={retry}>Try again</Button>
        </p>
      ) : (
        <p className="text-4xl font-bold">{data?.value}</p>
      )}
      <p className="text-sm text-neutral-400">{data?.detail ?? description}</p>
      <Link
        className={`text-sm font-semibold hover:underline ${accent}`}
        to={to}
        state={{ fromOverview: true }}
      >
        {action}
      </Link>
    </section>
  )
}
