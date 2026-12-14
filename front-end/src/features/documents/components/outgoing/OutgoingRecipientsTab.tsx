import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import Button from '@/shared/components/Button.tsx'
import {
  ConfirmDeactivateDialog,
  CrudFormDialog,
} from '@/shared/components/CrudPageLayout.tsx'
import FormField from '@/shared/components/FormField.tsx'
import { DeleteIcon, EditIcon } from '@/shared/components/Icons.tsx'
import { crudRowIconClassName } from '@/shared/components/crudStyles.ts'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { outgoingDocumentsApi } from '@/features/documents/api/outgoingDocumentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import RecipientFormDialog from '@/features/documents/components/outgoing/RecipientFormDialog.tsx'
import type { DocumentRecipient } from '@/features/documents/types.ts'

function todayLocalIsoDate(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function recipientDisplayName(recipient: DocumentRecipient): string {
  return (
    recipient.departmentName ??
    recipient.organizationName ??
    `Recipient #${recipient.id}`
  )
}

function MarkSentDialog({
  documentId,
  recipient,
  onClose,
  onSaved,
}: {
  documentId: number
  recipient: DocumentRecipient
  onClose: () => void
  onSaved: (updated: DocumentRecipient) => void
}) {
  const modalRef = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [sentDateError, setSentDateError] = useState('')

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
    if (!submitting && sentDateError) {
      const input = modalRef.current?.querySelector<HTMLElement>('#sentDate')
      input?.focus()
    }
  }, [sentDateError, submitting])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const data = new FormData(event.currentTarget)
    const sentDate = String(data.get('sentDate') ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sentDate)) {
      setSentDateError('Enter a valid sent date.')
      return
    }
    setSentDateError('')
    setError('')
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    try {
      const updated = await outgoingDocumentsApi.markRecipientSent(
        documentId,
        recipient.id,
        sentDate,
        controller.signal,
      )
      if (!controller.signal.aborted) onSaved(updated)
    } catch (caught) {
      if (controller.signal.aborted) return
      const failure = documentError(caught)
      setError(failure.message)
      if (failure.fields.sentDate) setSentDateError(failure.fields.sentDate)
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
      titleId="mark-sent-title"
      title="Mark recipient as sent"
      formKey={String(recipient.id)}
      modalMessage={error}
      submitting={submitting}
      isCreate={false}
      submitLabel="Confirm sent"
      onClose={onClose}
      onSubmit={submit}
    >
      <p className="text-sm text-neutral-300">
        Recipient: <strong>{recipientDisplayName(recipient)}</strong>
      </p>
      <FormField
        name="sentDate"
        label="Sent date"
        error={sentDateError}
        required
      >
        <input
          id="sentDate"
          name="sentDate"
          type="date"
          defaultValue={todayLocalIsoDate()}
          required
          autoFocus
          aria-invalid={Boolean(sentDateError)}
          aria-describedby={sentDateError ? 'sentDate-error' : undefined}
        />
      </FormField>
    </CrudFormDialog>
  )
}

function RemoveRecipientDialog({
  documentId,
  recipient,
  onClose,
  onRemoved,
}: {
  documentId: number
  recipient: DocumentRecipient
  onClose: () => void
  onRemoved: (recipientId: number) => void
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
      await outgoingDocumentsApi.removeRecipient(
        documentId,
        recipient.id,
        controller.signal,
      )
      if (!controller.signal.aborted) onRemoved(recipient.id)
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
      confirmTitleId="remove-recipient-title"
      title="Remove recipient?"
      description={
        <>
          Remove “{recipientDisplayName(recipient)}” from this outgoing
          document?
        </>
      }
      errorMessage={error}
      submitting={submitting}
      confirmLabel="Remove"
      pendingLabel="Removing…"
      onClose={onClose}
      onConfirm={() => void confirm()}
    />
  )
}

export default function OutgoingRecipientsTab({
  documentId,
  canManage,
  canMarkSent,
  documentStatus,
}: {
  documentId: number
  canManage: boolean
  canMarkSent: boolean
  documentStatus: string
}) {
  const { data, error, loading, retry, setData } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        outgoingDocumentsApi.listRecipients(documentId, signal),
      [documentId],
    ),
  )

  const [formTarget, setFormTarget] = useState<
    DocumentRecipient | null | undefined
  >(undefined)
  const [markTarget, setMarkTarget] = useState<DocumentRecipient | null>(null)
  const [removeTarget, setRemoveTarget] = useState<DocumentRecipient | null>(
    null,
  )
  const [statusMessage, setStatusMessage] = useState('')

  const recipients = data ?? []
  const sentCount = recipients.filter(
    (item) => item.dispatchStatus === 'SENT',
  ).length
  const showActions = canManage || canMarkSent

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm text-neutral-300">
            {recipients.length}{' '}
            {recipients.length === 1 ? 'recipient' : 'recipients'} · {sentCount}{' '}
            sent
          </p>
          {canManage && !canMarkSent && documentStatus !== 'PUBLISHED' && (
            <p className="text-xs text-neutral-400">
              Publish this document to mark recipients as sent.
            </p>
          )}
        </div>
        {canManage && (
          <Button variant="primary" onClick={() => setFormTarget(null)}>
            Add recipient
          </Button>
        )}
      </div>

      {statusMessage && (
        <p role="status" className="text-sm text-emerald-300">
          {statusMessage}
        </p>
      )}

      {loading ? (
        <p role="status">Loading recipients…</p>
      ) : error ? (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>Retry recipients</Button>
        </p>
      ) : recipients.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No recipients assigned to this outgoing document yet.
        </p>
      ) : (
        <div
          className="overflow-x-auto rounded-xl border border-stroke/80 bg-[#121212]/30"
          role="region"
          aria-label="Recipients table"
          tabIndex={0}
        >
          <table className="data-table min-w-180" aria-label="Recipients">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Recipient</th>
                <th scope="col">Delivery method</th>
                <th scope="col">Dispatch status</th>
                <th scope="col">Sent date</th>
                {showActions && (
                  <th scope="col" className="text-right">
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {recipients.map((recipient) => {
                const name = recipientDisplayName(recipient)
                const isSent = recipient.dispatchStatus === 'SENT'
                return (
                  <tr key={recipient.id}>
                    <td>
                      {recipient.departmentId !== null
                        ? 'Internal'
                        : 'External'}
                    </td>
                    <td>{name}</td>
                    <td>{recipient.sendMethodName}</td>
                    <td>
                      <span
                        className={`inline-flex rounded-full px-3 py-1 text-xs whitespace-nowrap ${
                          isSent
                            ? 'text-emerald-200 bg-emerald-950/50'
                            : 'text-amber-200 bg-amber-950/50'
                        }`}
                      >
                        {isSent ? 'Sent' : 'Pending'}
                      </span>
                    </td>
                    <td>{recipient.sentDate ?? '—'}</td>
                    {showActions && (
                      <td className="text-right">
                        {!isSent && (
                          <div className="inline-flex items-center justify-end gap-2 align-middle">
                            {canMarkSent && (
                              <Button
                                variant="secondary"
                                aria-label={`Mark ${name} as sent`}
                                onClick={() => setMarkTarget(recipient)}
                              >
                                Mark as sent
                              </Button>
                            )}
                            {canManage && (
                              <>
                                <Button
                                  variant="icon"
                                  className={crudRowIconClassName}
                                  aria-label={`Edit ${name}`}
                                  title="Edit recipient"
                                  onClick={() => setFormTarget(recipient)}
                                >
                                  <EditIcon />
                                </Button>
                                <Button
                                  variant="icon"
                                  className={`${crudRowIconClassName} row-action--danger`}
                                  aria-label={`Remove ${name}`}
                                  title="Remove recipient"
                                  onClick={() => setRemoveTarget(recipient)}
                                >
                                  <DeleteIcon />
                                </Button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {formTarget !== undefined && (
        <RecipientFormDialog
          documentId={documentId}
          recipient={formTarget}
          onClose={() => setFormTarget(undefined)}
          onSaved={(saved) => {
            const editing = Boolean(formTarget)
            setData(
              editing
                ? recipients.map((item) =>
                    item.id === saved.id ? saved : item,
                  )
                : [...recipients, saved],
            )
            setFormTarget(undefined)
            setStatusMessage(
              editing ? 'Recipient updated.' : 'Recipient added.',
            )
          }}
        />
      )}

      {markTarget && (
        <MarkSentDialog
          documentId={documentId}
          recipient={markTarget}
          onClose={() => setMarkTarget(null)}
          onSaved={(updated) => {
            setData(
              recipients.map((item) =>
                item.id === updated.id ? updated : item,
              ),
            )
            setMarkTarget(null)
            setStatusMessage('Recipient marked as sent.')
          }}
        />
      )}

      {removeTarget && (
        <RemoveRecipientDialog
          documentId={documentId}
          recipient={removeTarget}
          onClose={() => setRemoveTarget(null)}
          onRemoved={(removedId) => {
            setData(recipients.filter((item) => item.id !== removedId))
            setRemoveTarget(null)
            setStatusMessage('Recipient removed.')
          }}
        />
      )}
    </div>
  )
}
