import { useCallback, useEffect } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import {
  formatIncomingDeadline,
  isIncomingOverdue,
} from '@/features/documents/incomingDeadline.ts'
import { incomingStatuses } from '@/features/documents/types.ts'
import DocumentStatusBadge from '@/features/documents/components/DocumentStatusBadge.tsx'
import {
  CrudPagination,
  CrudToolbar,
} from '@/shared/components/CrudPageLayout.tsx'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'

const statuses = [
  { value: '', label: 'All statuses' },
  ...Object.entries(incomingStatuses)
    .filter(([value]) => value !== 'NEW')
    .map(([value, label]) => ({ value, label })),
]

export default function MyTasksPage() {
  const { user } = useAuth()
  return user?.roles.includes('EMPLOYEE') ? (
    <TaskList key={user.id} />
  ) : (
    <section className="p-6 sm:p-10">
      <h1 className="mt-3 text-3xl">My tasks</h1>
      <p className="mt-4 text-neutral-400">
        Incoming documents are assigned to employees. Assign them from the
        incoming documents list.
      </p>
      <Link className="text-link" to="/documents/incoming">
        Go to incoming documents
      </Link>
    </section>
  )
}

function TaskList() {
  const { search } = useLocation()
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('page') ?? 0)
  const page = Number.isSafeInteger(rawPage) && rawPage >= 0 ? rawPage : 0
  const rawSize = Number(params.get('size'))
  const size = rawSize === 20 || rawSize === 50 ? rawSize : 10
  const rawStatus = params.get('status')
  const status =
    statuses.find(({ value }) => value === rawStatus)?.value || undefined
  const tasks = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        incomingDocumentsApi.listMyTasks({ page, size, status }, signal),
      [page, size, status],
    ),
  )
  const lastPage = tasks.data ? Math.max(tasks.data.totalPages - 1, 0) : page

  useEffect(() => {
    if (page > lastPage) {
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.set('page', String(lastPage))
          return next
        },
        { replace: true },
      )
    }
  }, [page, lastPage, setParams])

  function navigateList(
    nextPage: number,
    nextSize: number,
    nextStatus: string,
  ) {
    const next = new URLSearchParams({
      page: String(nextPage),
      size: String(nextSize),
    })
    if (nextStatus) next.set('status', nextStatus)
    setParams(next)
  }

  return (
    <section className="min-w-0 p-6 sm:p-10">
      <h1 className="mb-2 mt-3 text-3xl">My tasks</h1>
      <p className="mb-6 text-neutral-400">
        Incoming documents assigned to you.
      </p>
      <CrudToolbar
        statusOptions={statuses}
        statusFilter={status ?? ''}
        onStatusFilterChange={(next) => navigateList(0, size, next)}
        resultCount={tasks.data?.totalElements ?? 0}
        resultNoun={['task', 'tasks']}
      />
      {tasks.loading ? (
        <p role="status">Loading tasks…</p>
      ) : tasks.error !== undefined ? (
        <p role="alert">
          {documentError(tasks.error).message}{' '}
          <Button onClick={tasks.retry}>Retry tasks</Button>
        </p>
      ) : (
        tasks.data &&
        page <= lastPage && (
          <>
            <div
              className="overflow-x-auto rounded-xl border border-stroke"
              role="region"
              aria-label="My tasks table"
              tabIndex={0}
            >
              <table aria-label="My tasks" className="data-table min-w-180">
                <thead>
                  <tr>
                    {[
                      'Document / original number',
                      'Assigned by',
                      'Due date',
                      'Status',
                      'Action',
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tasks.data.content.map((doc) => (
                    <tr key={doc.id}>
                      <td>
                        <div>{doc.summary}</div>
                        <div className="text-neutral-400">
                          {doc.incoming?.originalNumber}
                        </div>
                      </td>
                      <td>{doc.incoming?.assignment?.assignedBy ?? '—'}</td>
                      <td>
                        {doc.incoming
                          ? formatIncomingDeadline(doc.incoming.dueAt)
                          : '—'}
                      </td>
                      <td>
                        <DocumentStatusBadge
                          status={doc.status}
                          overdue={isIncomingOverdue(doc)}
                        />
                      </td>
                      <td>
                        <Link
                          className="text-link"
                          to={`/documents/${doc.id}`}
                          state={{ myTasksSearch: search }}
                        >
                          Open task
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {!tasks.data.content.length && (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 text-center text-neutral-400"
                      >
                        No tasks match these filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <CrudPagination
              page={page}
              totalPages={tasks.data.totalPages}
              size={size}
              onPageChange={(next) => navigateList(next, size, status ?? '')}
              onSizeChange={(next) => navigateList(0, next, status ?? '')}
            />
          </>
        )
      )}
    </section>
  )
}
