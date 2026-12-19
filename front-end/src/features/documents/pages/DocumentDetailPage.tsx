import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { dossiersApi } from '@/features/dossiers/api/dossiersApi.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import {
  canAddIncomingScan,
  canEditDraft,
  isReceivedOnly,
  canManageOutgoingRecipients,
  canManageReplyLinks,
  canMarkRecipientSent,
  canUseApprovalInbox,
} from '@/features/documents/permissions.ts'
import { documentDirections } from '@/features/documents/types.ts'
import {
  formatIncomingDeadline,
  isIncomingOverdue,
} from '@/features/documents/incomingDeadline.ts'
import DocumentStatusBadge from '@/features/documents/components/DocumentStatusBadge.tsx'
import DocumentFormDialog from '@/features/documents/components/drafts/DocumentFormDialog.tsx'
import DeleteDraftDialog from '@/features/documents/components/drafts/DeleteDraftDialog.tsx'
import DocumentHistoryTab from '@/features/documents/components/workflow/DocumentHistoryTab.tsx'
import DocumentAttachmentsTab from '@/features/documents/components/attachments/DocumentAttachmentsTab.tsx'
import DocumentWorkflowActions from '@/features/documents/components/workflow/DocumentWorkflowActions.tsx'
import IncomingTaskActions from '@/features/documents/components/incoming/IncomingTaskActions.tsx'
import IncomingAssignmentHistory from '@/features/documents/components/incoming/IncomingAssignmentHistory.tsx'
import OutgoingRecipientsTab from '@/features/documents/components/outgoing/OutgoingRecipientsTab.tsx'
import OutgoingReplyLinksTab from '@/features/documents/components/outgoing/OutgoingReplyLinksTab.tsx'
import IncomingRepliedBySection from '@/features/documents/components/outgoing/IncomingRepliedBySection.tsx'

type DetailTabId = 'info' | 'recipients' | 'replies' | 'attachments' | 'history'

export default function DocumentDetailPage() {
  const { id } = useParams()
  const { user } = useAuth()
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0)
    return (
      <section className="p-10">
        <p role="alert">This document no longer exists.</p>
      </section>
    )
  return (
    <DocumentDetailView
      key={`${id}-${user?.id}-${user?.departmentId}-${user?.roles.join(',')}`}
      id={Number(id)}
    />
  )
}
function FetchedRecordLink({ dossierId }: { dossierId: number }) {
  const { data } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        dossiersApi.get(dossierId, signal).catch(() => null),
      [dossierId],
    ),
  )
  return (
    <Link className="text-link" to={`/records/${dossierId}`}>
      {data
        ? `${data.code} — ${data.name}${data.closed ? ' (closed)' : ''}`
        : `Record #${dossierId}`}
    </Link>
  )
}

function DocumentDetailView({ id }: { id: number }) {
  const { user } = useAuth()
  const isStaff = Boolean(
    user && (user.roles.includes('MANAGER') || user.roles.includes('EMPLOYEE')),
  )
  const navigate = useNavigate()
  const location = useLocation()
  const {
    data: doc,
    error,
    loading,
    retry,
    setData,
  } = useFetch(
    useCallback(
      (signal: AbortSignal) => documentsApi.get(id, signal, user),
      [id, user],
    ),
  )
  // Bumped after a save so the tabs reload attachments and history.
  const [tabRevision, setTabRevision] = useState(0)
  const [tab, setTab] = useState<DetailTabId>('info')
  const [modal, setModal] = useState<'edit' | 'delete' | null>(null)
  const [editOnLoad, setEditOnLoad] = useState(
    location.state?.editDraftId === id,
  )
  // Consume the navigation request once, after a successful read (including Retry).
  if (editOnLoad && doc) {
    setEditOnLoad(false)
    if (
      doc.id === id &&
      String(doc.createdBy) === user?.id &&
      canEditDraft(user, doc)
    )
      setModal('edit')
  }
  useEffect(() => {
    if (!doc || location.state?.editDraftId !== id) return
    const next = { ...location.state }
    delete next.editDraftId
    void navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      { replace: true, state: next },
    )
  }, [doc, id, location, navigate])
  const [ocrSummaryPrefill, setOcrSummaryPrefill] = useState<
    string | undefined
  >(undefined)
  const [workflowLocked, setWorkflowLocked] = useState(false)
  const [workflowNotice, setWorkflowNotice] = useState('')
  const [workflowReadError, setWorkflowReadError] = useState<{
    message: string
    retryable: boolean
  } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  function reload() {
    setModal(null)
    setWorkflowLocked(false)
    setWorkflowReadError(null)
    setTabRevision((n) => n + 1)
    retry()
  }
  const markWorkflowUnavailable = useCallback(
    (message: string, retryable = true) =>
      setWorkflowReadError({ message, retryable }),
    [],
  )
  const focusHeading = useCallback(() => heading.current?.focus(), [])
  const currentReviewer =
    doc &&
    (doc.status === 'PENDING_APPROVAL' || doc.status === 'PENDING_PUBLICATION')
      ? doc.reviewerDepartmentId != null
        ? 'Department #' + doc.reviewerDepartmentId
        : doc.reviewerId != null
          ? doc.reviewerName || 'User #' + doc.reviewerId
          : undefined
      : undefined
  const pendingSearch: unknown = location.state?.pendingApprovalsSearch
  const taskSearch: unknown = location.state?.myTasksSearch
  const searchQuery: unknown = location.state?.searchQuery
  const fromSearch =
    typeof searchQuery === 'string' &&
    (searchQuery === '' || searchQuery.startsWith('?'))
  const fromTasks =
    user?.roles.includes('EMPLOYEE') &&
    typeof taskSearch === 'string' &&
    (taskSearch === '' || taskSearch.startsWith('?'))
  const fromInbox =
    canUseApprovalInbox(user) &&
    typeof pendingSearch === 'string' &&
    (pendingSearch === '' || pendingSearch.startsWith('?'))
  const tabItems: { id: DetailTabId; label: string }[] =
    doc?.direction === 'OUTGOING'
      ? [
          { id: 'info', label: 'Information' },
          { id: 'recipients', label: 'Recipients' },
          { id: 'replies', label: 'Reply documents' },
          { id: 'attachments', label: 'Attachments' },
          { id: 'history', label: 'Status history' },
        ]
      : [
          { id: 'info', label: 'Information' },
          { id: 'attachments', label: 'Attachments' },
          {
            id: 'history',
            label: doc?.incoming ? 'Assignment history' : 'Status history',
          },
        ]
  return (
    <section className="p-6 sm:p-10 min-w-0">
      <Link
        className="button button--secondary !rounded-full inline-flex"
        to={
          fromSearch
            ? { pathname: '/search', search: searchQuery }
            : fromTasks
              ? { pathname: '/tasks', search: taskSearch }
              : fromInbox
                ? {
                    pathname: '/documents/pending-approvals',
                    search: pendingSearch,
                  }
                : doc
                  ? `/documents/${doc.direction.toLowerCase()}`
                  : '/documents/incoming'
        }
      >
        {fromSearch
          ? 'Back to results'
          : fromTasks
            ? 'Back to My tasks'
            : fromInbox
              ? 'Back to pending approvals'
              : doc?.incoming
                ? 'Back to incoming documents'
                : 'Back to documents'}
      </Link>
      {doc?.incoming &&
        location.state?.incomingRegistered === true &&
        doc.status === 'NEW' && (
          <p role="status" className="mt-4">
            Incoming document registered.
          </p>
        )}
      {workflowNotice && (
        <p role="status" className="mt-4">
          {workflowNotice}
        </p>
      )}
      {workflowReadError ? (
        <p role="alert" className="mt-6">
          {workflowReadError.message}
          {workflowReadError.retryable && (
            <>
              {' '}
              <Button onClick={reload}>Retry document</Button>
            </>
          )}
        </p>
      ) : loading ? (
        <p role="status" className="mt-6">
          Loading document…
        </p>
      ) : error ? (
        <p role="alert" className="mt-6">
          {documentError(error).message}{' '}
          <Button onClick={reload}>Retry document</Button>
        </p>
      ) : (
        doc && (
          <>
            <div className="flex flex-col sm:flex-row items-start justify-between gap-5 my-6">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-neutral-400 mb-2">
                  {documentDirections[doc.direction]} correspondence
                </p>
                <h1
                  ref={heading}
                  tabIndex={-1}
                  className="text-3xl break-words mb-4"
                >
                  {doc.summary}
                </h1>
                {doc.incoming && (
                  <p className="mb-2 text-sm text-neutral-400">
                    {doc.incoming.originalNumber}
                  </p>
                )}
                <DocumentStatusBadge
                  status={doc.status}
                  overdue={isIncomingOverdue(doc)}
                />
              </div>
              <div className="flex flex-col items-start gap-3">
                {canEditDraft(user, doc) && !workflowLocked && (
                  <div className="flex flex-wrap gap-3">
                    <Button onClick={() => setModal('edit')}>Edit draft</Button>
                    <Button onClick={() => setModal('delete')}>
                      Delete draft
                    </Button>
                  </div>
                )}
                {doc.incoming ? (
                  <IncomingTaskActions
                    document={doc}
                    onChanged={(fresh, notice, action) => {
                      setData(fresh)
                      setWorkflowNotice(notice)
                      setTabRevision((n) => n + 1)
                      if (action === 'complete') setTab('history')
                    }}
                    onUnavailable={markWorkflowUnavailable}
                    focusHeading={focusHeading}
                  />
                ) : (
                  <DocumentWorkflowActions
                    document={doc}
                    onDocumentChanged={(fresh) => {
                      setData(fresh)
                      setTabRevision((n) => n + 1)
                    }}
                    onLockedChange={setWorkflowLocked}
                    onNotice={setWorkflowNotice}
                    onUnavailable={markWorkflowUnavailable}
                    focusHeading={focusHeading}
                  />
                )}
              </div>
            </div>
            <div
              role="tablist"
              aria-label="Document details"
              className="flex flex-wrap gap-x-5 gap-y-1 mb-6 border-b border-neutral-800"
            >
              {tabItems.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  ref={(element) => {
                    tabs.current[index] = element
                  }}
                  role="tab"
                  id={`document-tab-${item.id}`}
                  aria-controls="document-panel"
                  aria-selected={tab === item.id}
                  tabIndex={tab === item.id ? 0 : -1}
                  className={`shrink-0 whitespace-nowrap py-3 border-b-2 ${tab === item.id ? 'border-emerald-400 text-emphasis' : 'border-transparent text-neutral-400'}`}
                  onClick={() => setTab(item.id)}
                  onKeyDown={(event) => {
                    const count = tabItems.length
                    const next =
                      event.key === 'ArrowRight'
                        ? (index + 1) % count
                        : event.key === 'ArrowLeft'
                          ? (index - 1 + count) % count
                          : event.key === 'Home'
                            ? 0
                            : event.key === 'End'
                              ? count - 1
                              : undefined
                    if (next !== undefined) {
                      event.preventDefault()
                      setTab(tabItems[next].id)
                      tabs.current[next]?.focus()
                    }
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div
              role="tabpanel"
              id="document-panel"
              aria-labelledby={`document-tab-${tab}`}
              tabIndex={0}
            >
              {tab === 'info' && (
                <>
                  <dl className="grid sm:grid-cols-2 gap-6 rounded-xl border border-neutral-800 p-6">
                    {(
                      [
                        ['Document type', doc.lookups.documentType.name],
                        ['Urgency', doc.lookups.urgency.name],
                        ['Confidentiality', doc.lookups.confidentiality.name],
                        [
                          doc.incoming
                            ? 'Sending organization'
                            : 'Issuing organization',
                          doc.lookups.issuingOrganization.name,
                        ],
                        ['Responsible department', doc.lookups.department.name],
                        ...(doc.incoming
                          ? ([
                              [
                                'Original document number',
                                doc.incoming.originalNumber,
                              ],
                              ['Received date', doc.incoming.receivedDate],
                              [
                                'Processing deadline',
                                formatIncomingDeadline(doc.incoming.dueAt),
                              ],
                              ['Registered by', doc.incoming.registeredBy],
                              ...(doc.incoming.assignment
                                ? ([
                                    [
                                      'Assigned by',
                                      doc.incoming.assignment.assignedBy,
                                    ],
                                    [
                                      'Assignee',
                                      doc.incoming.assignment.employeeName,
                                    ],
                                    [
                                      'Instructions',
                                      doc.incoming.assignment.instructions,
                                    ],
                                  ] satisfies [string, ReactNode][])
                                : []),
                              ...(doc.incoming.result
                                ? ([
                                    ['Processing result', doc.incoming.result],
                                  ] satisfies [string, ReactNode][])
                                : []),
                            ] satisfies [string, ReactNode][])
                          : []),
                        ...(doc.revoked
                          ? [
                              ['Publication', 'Recalled'] satisfies [
                                string,
                                ReactNode,
                              ],
                            ]
                          : []),
                        ...(doc.issueDate
                          ? [
                              ['Issue date', doc.issueDate] satisfies [
                                string,
                                ReactNode,
                              ],
                            ]
                          : []),
                        ...(doc.documentNumber
                          ? [
                              [
                                'Document number',
                                doc.documentNumber,
                              ] satisfies [string, ReactNode],
                            ]
                          : []),
                        ...(currentReviewer && doc.approvalStep != null
                          ? [
                              [
                                'Approval progress',
                                'Approval level ' + doc.approvalStep,
                              ] satisfies [string, ReactNode],
                            ]
                          : []),
                        ...(currentReviewer
                          ? [
                              ['Reviewer', currentReviewer] satisfies [
                                string,
                                ReactNode,
                              ],
                            ]
                          : []),
                        ...(doc.incomingNumber
                          ? [
                              [
                                'Incoming register number',
                                doc.incomingNumber,
                              ] satisfies [string, ReactNode],
                            ]
                          : []),
                        [
                          'Record',
                          !doc.dossierId ? (
                            'None'
                          ) : doc.dossier ? (
                            isStaff ? (
                              <Link
                                className="text-link"
                                to={`/records/${doc.dossierId}`}
                              >
                                {doc.dossier.code} — {doc.dossier.name}
                                {doc.dossier.closed ? ' (closed)' : ''}
                              </Link>
                            ) : (
                              `${doc.dossier.code} — ${doc.dossier.name}${doc.dossier.closed ? ' (closed)' : ''}`
                            )
                          ) : isStaff ? (
                            <FetchedRecordLink dossierId={doc.dossierId} />
                          ) : (
                            `Record #${doc.dossierId}`
                          ),
                        ],
                        ...(!isReceivedOnly(user, doc)
                          ? [
                              [
                                'Created by',
                                doc.createdByName ?? `User ${doc.createdBy}`,
                              ] satisfies [string, ReactNode],
                            ]
                          : []),
                        [
                          'Created',
                          new Date(doc.createdAt).toLocaleString('en-GB'),
                        ],
                        ...(doc.updatedAt
                          ? [
                              [
                                'Updated',
                                new Date(doc.updatedAt).toLocaleString('en-GB'),
                              ] satisfies [string, ReactNode],
                            ]
                          : []),
                      ] satisfies [string, ReactNode][]
                    ).map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-sm text-neutral-400 mb-1">
                          {label}
                        </dt>
                        <dd className="whitespace-pre-wrap break-words">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {doc.direction === 'INCOMING' && (
                    <IncomingRepliedBySection
                      key={`${id}-${tabRevision}`}
                      documentId={id}
                    />
                  )}
                </>
              )}
              {tab === 'recipients' && doc.direction === 'OUTGOING' && (
                <OutgoingRecipientsTab
                  key={`${id}-${tabRevision}`}
                  documentId={id}
                  canManage={canManageOutgoingRecipients(user, doc)}
                  canMarkSent={canMarkRecipientSent(user, doc)}
                  documentStatus={doc.status}
                />
              )}
              {tab === 'replies' && doc.direction === 'OUTGOING' && (
                <OutgoingReplyLinksTab
                  key={`${id}-${tabRevision}`}
                  documentId={id}
                  canManage={canManageReplyLinks(user, doc)}
                />
              )}
              {tab === 'attachments' && (
                <DocumentAttachmentsTab
                  key={`${id}-${tabRevision}`}
                  documentId={id}
                  canManage={canEditDraft(user, doc)}
                  canAdd={
                    canEditDraft(user, doc) || canAddIncomingScan(user, doc)
                  }
                  receivedOnly={isReceivedOnly(user, doc)}
                  onUseOcrSummary={
                    canEditDraft(user, doc) && !workflowLocked
                      ? (text) => {
                          setOcrSummaryPrefill(text.trim().slice(0, 2000))
                          setModal('edit')
                        }
                      : undefined
                  }
                />
              )}
              {tab === 'history' &&
                (doc.incoming ? (
                  <IncomingAssignmentHistory
                    key={`${id}-${tabRevision}`}
                    documentId={id}
                  />
                ) : (
                  <DocumentHistoryTab
                    key={`${id}-${tabRevision}`}
                    documentId={id}
                  />
                ))}
            </div>
            {modal === 'edit' && (
              <DocumentFormDialog
                document={doc}
                direction={doc.direction}
                initialSummary={ocrSummaryPrefill}
                focusFallback={focusHeading}
                onClose={() => {
                  setModal(null)
                  setOcrSummaryPrefill(undefined)
                }}
                onReloaded={setData}
                onSaved={(document) => {
                  setModal(null)
                  setOcrSummaryPrefill(undefined)
                  setData(document)
                  setTabRevision((n) => n + 1)
                }}
              />
            )}
            {modal === 'delete' && (
              <DeleteDraftDialog
                document={doc}
                onClose={() => setModal(null)}
                onDeleted={() =>
                  navigate(`/documents/${doc.direction.toLowerCase()}`)
                }
                onConflict={reload}
              />
            )}
          </>
        )
      )}
    </section>
  )
}
