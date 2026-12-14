import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { env } from '@/config/env.ts'
import {
  documentsApi,
  triggerBlobDownload,
} from '@/features/documents/api/documentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import DocumentFilters from '@/features/documents/components/DocumentFilters.tsx'
import DocumentStatusBadge from '@/features/documents/components/DocumentStatusBadge.tsx'
import { isIncomingOverdue } from '@/features/documents/incomingDeadline.ts'
import {
  documentDirections,
  backendDocumentStatuses,
  documentStatuses,
  incomingStatuses,
  type DocumentDirection,
  type DocumentExportFormat,
} from '@/features/documents/types.ts'
import Button from '@/shared/components/Button.tsx'
import {
  CrudPagination,
  CrudToolbar,
} from '@/shared/components/CrudPageLayout.tsx'
import Select from '@/shared/components/Select.tsx'
import { crudFilterClassName } from '@/shared/components/crudStyles.ts'
import { useFetch } from '@/shared/hooks/useFetch.ts'

const sortOptions = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
] as const

function foldSearchText(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')
}

function highlight(text: string, keyword?: string) {
  const needle = foldSearchText(keyword ?? '')
  if (!needle) return text
  let folded = ''
  const positions: { start: number; end: number }[] = []
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const segment = foldSearchText(match[0])
    folded += segment
    const span = { start: match.index, end: match.index + match[0].length }
    for (let i = 0; i < segment.length; i++) positions.push(span)
  }
  const parts: ReactNode[] = []
  let cursor = 0
  for (
    let index = folded.indexOf(needle);
    index !== -1;
    index = folded.indexOf(needle, index + needle.length)
  ) {
    const start = positions[index].start
    const end = positions[index + needle.length - 1].end
    parts.push(
      text.slice(cursor, start),
      <mark key={index} className="rounded bg-amber-300/25 text-amber-100">
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  return parts.length ? [...parts, text.slice(cursor)] : text
}

function Notice({
  title,
  text,
  action,
  alert = false,
}: {
  title: string
  text: string
  action?: ReactNode
  alert?: boolean
}) {
  return (
    <div
      role={alert ? 'alert' : undefined}
      className="rounded-xl border border-stroke px-6 py-14 text-center"
    >
      <h2 className={`text-xl font-semibold ${alert ? 'text-red-300' : ''}`}>
        {title}
      </h2>
      <p className="mt-2 text-sm text-neutral-400">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export default function DocumentSearchPage() {
  const { user } = useAuth()
  return (
    <Search
      key={`${user?.id}-${user?.departmentId}-${user?.roles.join(',')}`}
    />
  )
}

function Search() {
  const [params, setParams] = useSearchParams()
  const { search } = useLocation()
  const positive = (name: string) => {
    const value = Number(params.get(name))
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  }
  const keyword = params.get('keyword')?.trim() || undefined
  const directionParam = params.get('direction') ?? ''
  const direction = Object.hasOwn(documentDirections, directionParam)
    ? (directionParam as DocumentDirection)
    : undefined
  const workflowStatuses = env.mockEnabled
    ? documentStatuses
    : backendDocumentStatuses
  const statuses =
    !direction || direction === 'INCOMING'
      ? { ...workflowStatuses, ...incomingStatuses }
      : workflowStatuses
  const statusParam = params.get('status') ?? ''
  const status = Object.hasOwn(statuses, statusParam) ? statusParam : undefined
  const documentTypeId = positive('documentTypeId')
  const departmentId = positive('departmentId')
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest'
  const page = positive('page') ?? 0
  const rawSize = Number(params.get('size'))
  const size = rawSize === 20 || rawSize === 50 ? rawSize : 10
  const hasCriteria = Boolean(
    keyword || direction || status || documentTypeId || departmentId,
  )

  const list = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        hasCriteria
          ? documentsApi.list(
              {
                keyword,
                direction,
                status,
                documentTypeId,
                departmentId,
                sort,
                page,
                size,
              },
              signal,
            )
          : Promise.resolve(null),
      [
        hasCriteria,
        keyword,
        direction,
        status,
        documentTypeId,
        departmentId,
        sort,
        page,
        size,
      ],
    ),
  )
  // Keep the last rows mounted while refetching, so keyboard focus survives.
  const [previous, setPrevious] = useState(list.data)
  if (list.data !== undefined && list.data !== previous) setPrevious(list.data)
  const data =
    list.data === undefined && previous?.totalElements ? previous : list.data

  const [input, setInput] = useState(keyword ?? '')
  const [prevKeyword, setPrevKeyword] = useState(keyword)
  if (keyword !== prevKeyword) {
    setPrevKeyword(keyword)
    // Leave a trailing space alone while the user is still typing.
    if ((keyword ?? '') !== input.trim()) setInput(keyword ?? '')
  }
  const trimmed = input.trim()
  useEffect(() => {
    if (trimmed === (keyword ?? '')) return
    const timer = window.setTimeout(() => {
      setParams((current) => {
        const next = new URLSearchParams(current)
        if (trimmed) next.set('keyword', trimmed)
        else next.delete('keyword')
        next.delete('page')
        return next
      })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [trimmed, keyword, setParams])

  const lastPage = list.data ? Math.max(0, list.data.totalPages - 1) : page
  useEffect(() => {
    if (page <= lastPage) return
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.set('page', String(lastPage))
        return next
      },
      { replace: true },
    )
  }, [page, lastPage, setParams])

  const [exportState, setExportState] = useState<{
    key: string
    format: DocumentExportFormat
  } | null>(null)
  const [exportErrorState, setExportErrorState] = useState<{
    key: string
    message: string
  } | null>(null)
  const exporting = exportState?.key === search ? exportState.format : null
  const exportError =
    exportErrorState?.key === search ? exportErrorState.message : ''
  const exportAction = useRef<AbortController | null>(null)

  useEffect(() => () => exportAction.current?.abort(), [search])

  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setExportErrorState(null)
    setParams(next)
  }

  async function exportDocuments(format: DocumentExportFormat) {
    exportAction.current?.abort()
    const controller = new AbortController()
    exportAction.current = controller
    setExportState({ key: search, format })
    setExportErrorState(null)
    try {
      const { blob, fileName } = await documentsApi.exportFile(
        format,
        {
          keyword,
          direction,
          status,
          documentTypeId,
          departmentId,
          sort,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      triggerBlobDownload(blob, fileName)
    } catch (error) {
      if (!controller.signal.aborted)
        setExportErrorState({
          key: search,
          message: documentError(error).message,
        })
    } finally {
      if (exportAction.current === controller) setExportState(null)
    }
  }

  function results() {
    if (!hasCriteria)
      return (
        <Notice
          title="Find a document"
          text="Enter a keyword or apply a filter to get started."
        />
      )
    if (list.error !== undefined)
      return (
        <Notice
          alert
          title="Could not load search results"
          text="Your search and filters are still here. Try again to reload results."
          action={<Button onClick={list.retry}>Try again</Button>}
        />
      )
    if (!data || page > lastPage)
      return (
        <div role="status">
          Loading documents…
          <div aria-hidden="true" className="mt-4 flex flex-col gap-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-11 animate-pulse rounded-lg bg-neutral-900"
              />
            ))}
          </div>
        </div>
      )
    if (!data.totalElements)
      return (
        <Notice
          title="No matching documents"
          text="Try a different keyword or clear your filters."
          action={<Button onClick={() => setParams({})}>Clear search</Button>}
        />
      )
    return (
      <>
        <div
          className="overflow-x-auto rounded-xl border border-stroke"
          role="region"
          aria-label="Search results table"
          aria-busy={list.loading}
          tabIndex={0}
        >
          <table className="data-table min-w-180" aria-label="Search results">
            <thead>
              <tr>
                {['Document', 'Type', 'Department', 'Status', 'Details'].map(
                  (label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {data.content.map((doc) => (
                <tr key={doc.id}>
                  <td>
                    <div className="max-w-md break-words">
                      {highlight(doc.summary, keyword)}
                    </div>
                    <div className="text-neutral-400">
                      {[
                        ...new Set([
                          doc.documentNumber,
                          doc.incomingNumber,
                          doc.incoming?.originalNumber,
                        ]),
                      ].map(
                        (number) =>
                          number && (
                            <span key={number}>
                              {highlight(number, keyword)} ·{' '}
                            </span>
                          ),
                      )}
                      {documentDirections[doc.direction]}
                    </div>
                    {doc.ocrSnippet && (
                      <div className="max-w-md break-words text-neutral-400">
                        …{highlight(doc.ocrSnippet, keyword)}…
                      </div>
                    )}
                  </td>
                  <td>{doc.documentTypeName}</td>
                  <td>{doc.departmentName}</td>
                  <td>
                    <DocumentStatusBadge
                      status={doc.status}
                      overdue={isIncomingOverdue(doc)}
                    />
                  </td>
                  <td>
                    <Link
                      className="text-link whitespace-nowrap"
                      to={`/documents/${doc.id}`}
                      state={{ searchQuery: search }}
                      aria-label={`Open ${doc.summary}`}
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <CrudPagination
          page={page}
          totalPages={data.totalPages}
          size={size}
          onPageChange={(next) => change('page', String(next))}
          onSizeChange={(next) => change('size', String(next))}
        />
      </>
    )
  }

  return (
    <section className="min-w-0 p-6 sm:p-10">
      <h1 className="mb-2 mt-3 text-3xl">Search documents</h1>
      <p className="mb-6 text-neutral-400">
        Search by summary, document number, or original reference.
      </p>
      <CrudToolbar
        search={input}
        onSearchChange={setInput}
        searchAriaLabel="Search keyword"
        statusFilter={status ?? ''}
        onStatusFilterChange={(value) => change('status', value)}
        statusOptions={[
          { value: '', label: 'All statuses' },
          ...Object.entries(statuses).map(([value, label]) => ({
            value,
            label,
          })),
        ]}
        resultCount={list.error === undefined ? data?.totalElements : undefined}
        resultNoun={['document', 'documents']}
        extraFilters={
          <>
            <Select
              aria-label="Filter by direction"
              className={crudFilterClassName}
              value={direction ?? ''}
              onChange={(e) => change('direction', e.target.value)}
            >
              <option value="">All directions</option>
              {Object.entries(documentDirections).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <DocumentFilters
              documentTypeId={documentTypeId}
              departmentId={departmentId}
              onChange={change}
            />
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Sort by" className="flex gap-1">
              {sortOptions.map(({ value, label }) => (
                <Button
                  key={value}
                  variant="secondary"
                  className={`!rounded-full ${sort === value ? '!bg-emerald-950 !text-emerald-200' : ''}`}
                  aria-pressed={sort === value}
                  onClick={() => change('sort', value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button
              variant="secondary"
              className="!rounded-full"
              disabled={exporting !== null}
              onClick={() => void exportDocuments('xlsx')}
            >
              {exporting === 'xlsx' ? 'Exporting Excel…' : 'Export Excel'}
            </Button>
            <Button
              variant="secondary"
              className="!rounded-full"
              disabled={exporting !== null}
              onClick={() => void exportDocuments('pdf')}
            >
              {exporting === 'pdf' ? 'Exporting PDF…' : 'Export PDF'}
            </Button>
          </div>
        }
      />
      {exportError && (
        <p role="alert" className="mb-4 text-red-300">
          {exportError}
        </p>
      )}
      {results()}
    </section>
  )
}
