import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link } from 'react-router'
import Button from '@/shared/components/Button.tsx'
import {
  ConfirmDeactivateDialog,
  CrudFormDialog,
} from '@/shared/components/CrudPageLayout.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { outgoingDocumentsApi } from '@/features/documents/api/outgoingDocumentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import {
  documentStatuses,
  incomingStatuses,
  type DocumentReplyLink,
} from '@/features/documents/types.ts'

const allStatuses: Record<string, string> = {
  ...documentStatuses,
  ...incomingStatuses,
}

function statusLabel(status: string): string {
  return Object.hasOwn(allStatuses, status) ? allStatuses[status] : 'Unknown'
}

function LinkIncomingDialog({
  documentId,
  linkedTargetIds,
  onClose,
  onLinked,
}: {
  documentId: number
  linkedTargetIds: Set<number>
  onClose: () => void
  onLinked: (link: DocumentReplyLink) => void
}) {
  const modalRef = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [keyword, setKeyword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [targetError, setTargetError] = useState('')

  const incomingList = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        documentsApi.list(
          {
            direction: 'INCOMING',
            keyword: keyword.trim() || undefined,
            page: 0,
            size: 50,
          },
          signal,
        ),
      [keyword],
    ),
  )

  useEffect(() => {
    const trigger = window.document.activeElement as HTMLElement | null
    const dialog = modalRef.current!
    dialog.showModal()
    return () => {
      pending.current?.abort()
      dialog.close()
      trigger?.focus()
    }
  }, [])

  useLayoutEffect(() => {
    if (!submitting && targetError) {
      modalRef.current?.querySelector<HTMLElement>('#targetDocumentId')?.focus()
    }
  }, [submitting, targetError])

  const candidates = (incomingList.data?.content ?? []).filter(
    (doc) => !linkedTargetIds.has(doc.id),
  )

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || incomingList.loading || incomingList.error) return
    const data = new FormData(event.currentTarget)
    const targetDocumentId = Number(data.get('targetDocumentId'))
    if (!Number.isSafeInteger(targetDocumentId) || targetDocumentId <= 0) {
      setTargetError('Select an incoming document.')
      return
    }
    setTargetError('')
    setError('')
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    try {
      const created = await outgoingDocumentsApi.addReplyLink(
        documentId,
        targetDocumentId,
        controller.signal,
      )
      if (!controller.signal.aborted) onLinked(created)
    } catch (caught) {
      if (controller.signal.aborted) return
      const failure = documentError(caught)
      setError(failure.message)
      if (failure.fields.targetDocumentId) {
        setTargetError(failure.fields.targetDocumentId)
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setSubmitting(false)
      }
    }
  }

  return (
    <CrudFormDialog
      modalRef={modalRef}
      titleId="link-incoming-title"
      title="Link incoming document"
      formKey={String(documentId)}
      modalMessage={error && !targetError ? error : undefined}
      submitting={submitting}
      isCreate={true}
      submitDisabled={incomingList.loading || Boolean(incomingList.error)}
      submitLabel="Link document"
      pendingLabel="Linking…"
      onClose={onClose}
      onSubmit={submit}
    >
      <FormField name="incomingSearch" label="Search">
        <input
          id="incomingSearch"
          type="search"
          value={keyword}
          placeholder="Search incoming documents…"
          onChange={(event) => {
            setKeyword(event.target.value)
            setTargetError('')
            setError('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault()
          }}
        />
      </FormField>

      {incomingList.loading ? (
        <p role="status">Loading incoming documents…</p>
      ) : incomingList.error !== undefined ? (
        <p role="alert">
          {documentError(incomingList.error).message}{' '}
          <Button type="button" onClick={incomingList.retry}>
            Retry search
          </Button>
        </p>
      ) : candidates.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No matching incoming documents available to link.
        </p>
      ) : (
        <FormField
          name="targetDocumentId"
          label="Incoming document"
          error={targetError}
          required
        >
          <Select
            id="targetDocumentId"
            name="targetDocumentId"
            defaultValue=""
            required
            aria-invalid={Boolean(targetError)}
            aria-describedby={
              targetError ? 'targetDocumentId-error' : undefined
            }
          >
            <option value="">Select an incoming document</option>
            {candidates.map((doc) => (
              <option key={doc.id} value={String(doc.id)}>
                #{doc.id} —{' '}
                {doc.incoming?.originalNumber
                  ? `${doc.incoming.originalNumber} — `
                  : ''}
                {doc.summary}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </CrudFormDialog>
  )
}

function UnlinkDialog({
  documentId,
  link,
  onClose,
  onRemoved,
}: {
  documentId: number
  link: DocumentReplyLink
  onClose: () => void
  onRemoved: (linkId: number) => void
}) {
  const modalRef = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const trigger = window.document.activeElement as HTMLElement | null
    const dialog = modalRef.current!
    dialog.showModal()
    return () => {
      pending.current?.abort()
      dialog.close()
      trigger?.focus()
    }
  }, [])

  async function confirm() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    setError('')
    try {
      await outgoingDocumentsApi.removeReplyLink(
        documentId,
        link.id,
        controller.signal,
      )
      if (!controller.signal.aborted) onRemoved(link.id)
    } catch (caught) {
      if (!controller.signal.aborted) setError(documentError(caught).message)
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setSubmitting(false)
      }
    }
  }

  return (
    <ConfirmDeactivateDialog
      confirmModalRef={modalRef}
      confirmTitleId="unlink-incoming-title"
      title="Remove reply link?"
      description={
        <>
          Remove link to “{link.relatedDocument.summary}”? The incoming document
          will remain intact.
        </>
      }
      errorMessage={error}
      submitting={submitting}
      confirmLabel="Unlink"
      pendingLabel="Removing…"
      onClose={onClose}
      onConfirm={() => void confirm()}
    />
  )
}

export default function OutgoingReplyLinksTab({
  documentId,
  canManage,
}: {
  documentId: number
  canManage: boolean
}) {
  const { data, error, loading, retry, setData } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        outgoingDocumentsApi.listLinks(documentId, signal),
      [documentId],
    ),
  )

  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [unlinkTarget, setUnlinkTarget] = useState<DocumentReplyLink | null>(
    null,
  )
  const [statusMessage, setStatusMessage] = useState('')

  const links = data?.repliedTo ?? []
  const linkedTargetIds = new Set(links.map((link) => link.targetDocumentId))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-300">
          Replying to {links.length}{' '}
          {links.length === 1 ? 'incoming document' : 'incoming documents'}
        </p>
        {canManage && (
          <Button variant="primary" onClick={() => setLinkDialogOpen(true)}>
            Link incoming document
          </Button>
        )}
      </div>

      {statusMessage && (
        <p role="status" className="text-sm text-emerald-300">
          {statusMessage}
        </p>
      )}

      {loading ? (
        <p role="status">Loading reply links…</p>
      ) : error ? (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>Retry links</Button>
        </p>
      ) : links.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No incoming documents linked yet.
        </p>
      ) : (
        <ul aria-label="Reply links" className="space-y-3">
          {links.map((link) => (
            <li
              key={link.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 p-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <Link
                  className="text-link font-medium break-words"
                  to={`/documents/${link.targetDocumentId}`}
                >
                  {link.relatedDocument.originalNumber
                    ? `${link.relatedDocument.originalNumber} — `
                    : ''}
                  {link.relatedDocument.summary}
                </Link>
                <p className="text-sm text-neutral-400">
                  Document #{link.targetDocumentId} ·{' '}
                  {statusLabel(link.relatedDocument.status)}
                </p>
              </div>
              {canManage && (
                <Button
                  variant="secondary"
                  aria-label={`Unlink ${link.relatedDocument.summary}`}
                  onClick={() => setUnlinkTarget(link)}
                >
                  Unlink
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {linkDialogOpen && (
        <LinkIncomingDialog
          documentId={documentId}
          linkedTargetIds={linkedTargetIds}
          onClose={() => setLinkDialogOpen(false)}
          onLinked={(created) => {
            setData({
              repliedTo: [...links, created],
              repliedBy: data?.repliedBy ?? [],
            })
            setLinkDialogOpen(false)
            setStatusMessage('Incoming document linked.')
          }}
        />
      )}

      {unlinkTarget && (
        <UnlinkDialog
          documentId={documentId}
          link={unlinkTarget}
          onClose={() => setUnlinkTarget(null)}
          onRemoved={(removedId) => {
            setData({
              repliedTo: links.filter((item) => item.id !== removedId),
              repliedBy: data?.repliedBy ?? [],
            })
            setUnlinkTarget(null)
            setStatusMessage('Reply link removed.')
          }}
        />
      )}
    </div>
  )
}
