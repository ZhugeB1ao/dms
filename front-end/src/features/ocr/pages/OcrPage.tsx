import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import Button from '@/shared/components/Button.tsx'
import Select from '@/shared/components/Select.tsx'
import { CrudPagination } from '@/shared/components/CrudPageLayout.tsx'
import { crudFilterClassName } from '@/shared/components/crudStyles.ts'
import {
  EyeIcon,
  RegenerateIcon,
  SearchIcon,
} from '@/shared/components/Icons.tsx'
import { formatFileSize } from '@/features/documents/api/attachmentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import OcrResultDialog from '@/features/documents/components/attachments/OcrResultDialog.tsx'
import { documentDirections } from '@/features/documents/types.ts'
import { ocrApi } from '@/features/ocr/api/ocrApi.ts'
import type {
  OcrAttachmentPage,
  OcrAttachmentQuery,
  OcrAttachmentStatusFilter,
  OcrAttachmentSummary,
  OcrStatus,
} from '@/features/ocr/types.ts'

function statusBadge(status: OcrStatus | null) {
  switch (status) {
    case 'DONE':
      return {
        label: 'Done',
        className: 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300',
      }
    case 'PENDING':
      return {
        label: 'Processing…',
        className: 'border-amber-700/70 bg-amber-950/50 text-amber-300',
      }
    case 'FAILED':
      return {
        label: 'Failed',
        className: 'border-red-700/70 bg-red-950/50 text-red-300',
      }
    default:
      return {
        label: 'Not run',
        className: 'border-neutral-700 bg-neutral-900 text-neutral-300',
      }
  }
}

export default function OcrPage() {
  const [searchInput, setSearchInput] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<OcrAttachmentStatusFilter>('')
  const [query, setQuery] = useState<OcrAttachmentQuery>({
    page: 0,
    size: 10,
  })
  const [data, setData] = useState<OcrAttachmentPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submittingId, setSubmittingId] = useState<number | null>(null)
  const [dialogTarget, setDialogTarget] = useState<OcrAttachmentSummary | null>(
    null,
  )

  const generationRef = useRef(0)
  const listAbortRef = useRef<AbortController | null>(null)
  const actionAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort()
      actionAbortRef.current?.abort()
    }
  }, [])

  // Debounce keyword input before querying API.
  useEffect(() => {
    const trimmed = searchInput.trim() || undefined
    const timer = window.setTimeout(() => {
      setQuery((prev) =>
        prev.keyword === trimmed
          ? prev
          : { ...prev, keyword: trimmed, page: 0 },
      )
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const loadList = useCallback(
    async (silent = false) => {
      listAbortRef.current?.abort()
      const controller = new AbortController()
      listAbortRef.current = controller
      const currentGen = ++generationRef.current
      if (!silent) setLoading(true)
      setError('')
      try {
        const result = await ocrApi.list(query, controller.signal)
        if (controller.signal.aborted || currentGen !== generationRef.current)
          return
        const lastPage = Math.max(0, result.totalPages - 1)
        if (query.page > lastPage) {
          setQuery((prev) => ({ ...prev, page: lastPage }))
          return
        }
        setData(result)
      } catch (caught) {
        if (
          !controller.signal.aborted &&
          currentGen === generationRef.current
        ) {
          setError(documentError(caught).message)
        }
      } finally {
        if (
          !controller.signal.aborted &&
          currentGen === generationRef.current
        ) {
          setLoading(false)
        }
      }
    },
    [query],
  )

  useEffect(() => {
    void loadList(false)
  }, [loadList])

  const hasPending = Boolean(
    data?.content.some((row) => row.ocrStatus === 'PENDING'),
  )

  useEffect(() => {
    if (!hasPending) return
    const timer = window.setTimeout(() => {
      void loadList(true)
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [hasPending, data, loadList])

  async function handleRunOcr(row: OcrAttachmentSummary) {
    if (submittingId !== null) return
    actionAbortRef.current?.abort()
    const controller = new AbortController()
    actionAbortRef.current = controller
    setSubmittingId(row.attachmentId)
    setError('')
    setNotice('')
    try {
      await ocrApi.run(row.documentId, row.attachmentId, controller.signal)
      if (controller.signal.aborted) return
      setNotice(`OCR queued for "${row.fileName}".`)
      await loadList(true)
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(documentError(caught).message)
      }
    } finally {
      if (actionAbortRef.current === controller) {
        actionAbortRef.current = null
      }
      if (!controller.signal.aborted) {
        setSubmittingId(null)
      }
    }
  }

  function handleStatusChange(nextStatus: OcrAttachmentStatusFilter) {
    setStatusFilter(nextStatus)
    setQuery((prev) => ({
      ...prev,
      status: nextStatus || undefined,
      page: 0,
    }))
  }

  function handleClearFilters() {
    setSearchInput('')
    setStatusFilter('')
    setQuery((prev) => ({
      page: 0,
      size: prev.size,
    }))
  }

  const rows = data?.content ?? []
  const totalElements = data?.totalElements ?? 0
  const hasFilters = Boolean(searchInput.trim()) || Boolean(statusFilter)
  const activeTarget = dialogTarget
    ? (rows.find((row) => row.attachmentId === dialogTarget.attachmentId) ??
      dialogTarget)
    : null

  return (
    <section className="p-6 sm:p-10 min-w-0">
      <div className="max-w-[1440px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">
              OCR &amp; Scanned Attachments
            </h1>
            <p className="mt-1 text-sm text-neutral-400">
              Extract searchable text on demand from PDF and image attachments
              across your documents.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              disabled={loading}
              onClick={() => void loadList(false)}
            >
              <RegenerateIcon
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </Button>
            <Link
              to="/documents/incoming"
              className="button button--primary !rounded-full px-5 py-2 font-medium"
            >
              Browse documents
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-6">
          <div className="relative flex-1 min-w-[220px] max-w-[340px]">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8e8e8e] pointer-events-none">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search document, filename, or OCR text…"
              aria-label="Search scanned attachments"
              className="!min-h-[38px] !rounded-full !pl-10 !pr-4 !py-1.5 !bg-[#121212] !border-[#292929] !text-sm placeholder:!text-[#8e8e8e]"
            />
          </div>

          <Select
            value={statusFilter}
            onChange={(e) =>
              handleStatusChange(e.target.value as OcrAttachmentStatusFilter)
            }
            aria-label="Filter by OCR status"
            className={crudFilterClassName}
          >
            <option value="">All statuses</option>
            <option value="NOT_RUN">Not run</option>
            <option value="PENDING">Processing</option>
            <option value="DONE">Done</option>
            <option value="FAILED">Failed</option>
          </Select>

          {hasFilters && (
            <Button variant="secondary" onClick={handleClearFilters}>
              Clear filters
            </Button>
          )}

          <span className="text-sm text-[#8e8e8e] ml-2" role="status">
            {totalElements} {totalElements === 1 ? 'file' : 'files'}
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-800 bg-red-950/40 p-4 text-sm text-red-200"
          >
            <span>{error}</span>
            <Button variant="secondary" onClick={() => void loadList(false)}>
              Retry
            </Button>
          </div>
        )}

        {notice && (
          <p role="status" className="mb-4 text-sm text-emerald-300">
            {notice}
          </p>
        )}

        <div aria-busy={loading}>
          <div
            tabIndex={0}
            role="region"
            aria-label="Scanned attachments table"
            className="overflow-x-auto rounded-xl border border-neutral-800 bg-[#0c0c0c]"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">File &amp; Document</th>
                  <th scope="col">Size</th>
                  <th scope="col">OCR status</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading && !data ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-12 text-center text-neutral-400"
                    >
                      Loading scanned attachments…
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-12 text-center text-neutral-400"
                    >
                      {hasFilters
                        ? 'No scanned attachments match your filters.'
                        : 'No scanned PDF or image attachments found.'}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => {
                    const badge = statusBadge(row.ocrStatus)
                    const timestamp = row.ocrUpdatedAt ?? row.uploadedAt
                    const isBusy = submittingId === row.attachmentId
                    return (
                      <tr key={row.attachmentId}>
                        <td>
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setDialogTarget(row)}
                                className="font-medium text-left text-neutral-100 hover:underline underline-offset-4"
                              >
                                {row.fileName}
                              </button>
                              <span className="rounded-full border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300">
                                v{row.versionNo}
                              </span>
                            </div>
                            <div className="text-xs text-neutral-400">
                              <Link
                                to={`/documents/${row.documentId}`}
                                className="text-link !min-h-0 !p-0 text-xs"
                              >
                                {row.documentSummary ||
                                  `Document #${row.documentId}`}
                              </Link>{' '}
                              · {documentDirections[row.documentDirection]}
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap text-neutral-400">
                          {formatFileSize(row.fileSize)}
                        </td>
                        <td>
                          <div className="space-y-1">
                            <span
                              className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {row.ocrStatus === 'PENDING' && (
                              <progress
                                aria-label={`OCR progress for ${row.fileName}`}
                                className="block h-1.5 w-32 accent-emerald-400"
                              />
                            )}
                            {row.ocrStatus === 'FAILED' && row.ocrError && (
                              <p className="max-w-xs text-xs text-red-300 break-words">
                                {row.ocrError}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap text-xs text-neutral-400">
                          {timestamp
                            ? new Date(timestamp).toLocaleString('en-GB')
                            : '—'}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            {!row.ocrStatus ? (
                              <Button
                                variant="secondary"
                                disabled={isBusy || submittingId !== null}
                                onClick={() => void handleRunOcr(row)}
                              >
                                {isBusy ? 'Queueing…' : 'Run OCR'}
                              </Button>
                            ) : row.ocrStatus === 'PENDING' ? (
                              <Button variant="secondary" disabled>
                                Running…
                              </Button>
                            ) : row.ocrStatus === 'DONE' ? (
                              <>
                                <Button
                                  variant="secondary"
                                  onClick={() => setDialogTarget(row)}
                                >
                                  <EyeIcon />
                                  View text
                                </Button>
                                <Button
                                  variant="secondary"
                                  disabled={isBusy || submittingId !== null}
                                  onClick={() => void handleRunOcr(row)}
                                >
                                  Re-run
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  disabled={isBusy || submittingId !== null}
                                  onClick={() => void handleRunOcr(row)}
                                >
                                  Retry OCR
                                </Button>
                                <Button
                                  variant="secondary"
                                  onClick={() => setDialogTarget(row)}
                                >
                                  <EyeIcon />
                                  View text
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          <CrudPagination
            page={query.page}
            totalPages={data?.totalPages ?? 0}
            size={query.size}
            disabled={loading}
            onPageChange={(nextPage) =>
              setQuery((prev) => ({ ...prev, page: nextPage }))
            }
            onSizeChange={(nextSize) =>
              setQuery((prev) => ({
                ...prev,
                size: nextSize as 10 | 20 | 50,
                page: 0,
              }))
            }
          />
        </div>
      </div>

      {activeTarget && (
        <OcrResultDialog
          documentId={activeTarget.documentId}
          attachmentId={activeTarget.attachmentId}
          fileName={activeTarget.fileName}
          fileSize={activeTarget.fileSize}
          ocrStatus={activeTarget.ocrStatus}
          canUseAsSummary={false}
          retrying={submittingId === activeTarget.attachmentId}
          onRetry={() => void handleRunOcr(activeTarget)}
          onClose={() => setDialogTarget(null)}
        />
      )}
    </section>
  )
}
