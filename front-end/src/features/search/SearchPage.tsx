import { useCallback, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import DocumentStatusBadge from '@/features/documents/components/DocumentStatusBadge.tsx'
import { isIncomingOverdue } from '@/features/documents/incomingDeadline.ts'
import {
  documentDirections,
  filterStatuses,
  incomingStatuses,
} from '@/features/documents/types.ts'
import Highlight from '@/features/search/Highlight.tsx'
import Button from '@/shared/components/Button.tsx'
import {
  CrudPagination,
  CrudToolbar,
} from '@/shared/components/CrudPageLayout.tsx'
import { crudFilterClassName } from '@/shared/components/crudStyles.ts'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'

const statuses = { ...filterStatuses, ...incomingStatuses }
const sorts = {
  'createdAt:desc': 'Newest first',
  'createdAt:asc': 'Oldest first',
  'issueDate:desc': 'Latest issue date',
  'docNumber:asc': 'Document number',
  'summary:asc': 'Summary A–Z',
  'dueAt:asc': 'Nearest deadline',
}
const filterKeys = [
  'keyword',
  'direction',
  'status',
  'docTypeId',
  'departmentId',
  'urgencyId',
  'confidentialityId',
  'fromDate',
  'toDate',
  'overdueOnly',
] as const

const loadOptions = (signal: AbortSignal) =>
  Promise.all([
    categoryApi.listActive(undefined, signal),
    departmentApi.listActive(signal),
  ])

export default function SearchPage() {
  const [params, setParams] = useSearchParams()
  const query = params.toString()
  const keyword = params.get('keyword') ?? ''
  const [input, setInput] = useState(keyword)
  const [previousKeyword, setPreviousKeyword] = useState(keyword)
  // The header search box can change the URL while this page is open.
  if (keyword !== previousKeyword) {
    setPreviousKeyword(keyword)
    setInput(keyword)
  }
  const page = Math.max(0, Math.trunc(Number(params.get('page'))) || 0)
  const size = [20, 50].includes(Number(params.get('size')))
    ? Number(params.get('size'))
    : 10
  const sort = Object.hasOwn(sorts, params.get('sort') ?? '')
    ? (params.get('sort') as keyof typeof sorts)
    : 'createdAt:desc'

  const results = useFetch(
    useCallback(
      (signal: AbortSignal) => {
        const current = new URLSearchParams(query)
        const [field, order] = sort.split(':')
        const filters = Object.fromEntries(
          filterKeys.flatMap((key) => {
            const value = current.get(key)
            return value ? [[key, value]] : []
          }),
        )
        return documentsApi.search(
          { ...filters, sort: field, order, page, size },
          signal,
        )
      },
      [query, sort, page, size],
    ),
  )
  const options = useFetch(loadOptions)
  const [categories = [], departments = []] = options.data ?? []

  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next)
  }

  function filter(
    key: string,
    label: string,
    all: string,
    items: { id: number | string; name: string }[],
  ) {
    return (
      <Select
        aria-label={label}
        className={crudFilterClassName}
        value={params.get(key) ?? ''}
        onChange={(event) => change(key, event.target.value)}
      >
        <option value="">{all}</option>
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
    )
  }
  const byType = (type: string) =>
    categories.filter((item) => item.type === type)

  return (
    <section className="min-w-0 p-6 sm:p-10">
      <h1 className="mb-6 mt-3 text-3xl">Search documents</h1>
      <CrudToolbar
        search={input}
        onSearchChange={(value) => {
          setInput(value)
          setPreviousKeyword(value)
          change('keyword', value)
        }}
        searchAriaLabel="Search by keyword"
        statusFilter={params.get('status') ?? ''}
        onStatusFilterChange={(value) => change('status', value)}
        statusOptions={[
          { value: '', label: 'All statuses' },
          ...Object.entries(statuses).map(([value, label]) => ({
            value,
            label,
          })),
        ]}
        resultCount={results.data?.totalElements ?? 0}
        resultNoun={['document', 'documents']}
        extraFilters={
          <>
            {filter(
              'direction',
              'Filter by direction',
              'All directions',
              Object.entries(documentDirections).map(([id, name]) => ({
                id,
                name,
              })),
            )}
            {filter(
              'docTypeId',
              'Filter by type',
              'All document types',
              byType('DOC_TYPE'),
            )}
            {filter(
              'departmentId',
              'Filter by department',
              'All departments',
              departments,
            )}
            {filter(
              'urgencyId',
              'Filter by urgency',
              'Any urgency',
              byType('URGENCY'),
            )}
            {filter(
              'confidentialityId',
              'Filter by confidentiality',
              'Any confidentiality',
              byType('CONFIDENTIALITY'),
            )}
            {(['fromDate', 'toDate'] as const).map((key) => (
              <label
                key={key}
                className="flex items-center gap-2 text-sm text-neutral-400"
              >
                {key === 'fromDate' ? 'From date' : 'To date'}
                <input
                  type="date"
                  value={params.get(key) ?? ''}
                  onChange={(event) => change(key, event.target.value)}
                />
              </label>
            ))}
            <Select
              aria-label="Sort by"
              className={crudFilterClassName}
              value={sort}
              onChange={(event) => change('sort', event.target.value)}
            >
              {Object.entries(sorts).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </>
        }
        actions={
          <Button variant="secondary" onClick={() => setParams({})}>
            Clear filters
          </Button>
        }
      />
      {options.error !== undefined && (
        <p role="alert" className="mb-4">
          Unable to load filter options.{' '}
          <Button onClick={options.retry}>Retry filters</Button>
        </p>
      )}
      {results.loading ? (
        <p role="status">Searching…</p>
      ) : results.error !== undefined ? (
        <p role="alert">
          {documentError(results.error).message}{' '}
          <Button onClick={results.retry}>Retry search</Button>
        </p>
      ) : !results.data?.content.length ? (
        <p>No documents match these filters.</p>
      ) : (
        <>
          <div
            className="overflow-x-auto rounded-xl border border-neutral-800"
            role="region"
            aria-label="Search results table"
            tabIndex={0}
          >
            <table className="data-table min-w-225" aria-label="Search results">
              <thead>
                <tr>
                  {[
                    'Summary',
                    'Number',
                    'Direction',
                    'Document type',
                    'Department',
                    'Status',
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.data.content.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <Link
                        className="text-link inline-block min-w-40 max-w-sm break-words"
                        to={`/documents/${doc.id}`}
                      >
                        <Highlight text={doc.summary} keyword={keyword} />
                      </Link>
                    </td>
                    <td>
                      <Highlight
                        text={
                          doc.documentNumber ??
                          doc.incoming?.originalNumber ??
                          '—'
                        }
                        keyword={keyword}
                      />
                    </td>
                    <td>{documentDirections[doc.direction]}</td>
                    <td>{doc.documentTypeName}</td>
                    <td>{doc.departmentName}</td>
                    <td>
                      <DocumentStatusBadge
                        status={doc.status}
                        overdue={isIncomingOverdue(doc)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CrudPagination
            page={page}
            size={size}
            totalPages={results.data.totalPages}
            onPageChange={(next) => change('page', String(next))}
            onSizeChange={(next) => change('size', String(next))}
          />
        </>
      )}
    </section>
  )
}
