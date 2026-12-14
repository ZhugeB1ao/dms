import { useCallback } from 'react'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import DocumentStatusBadge from '@/features/documents/components/DocumentStatusBadge.tsx'
import { formatIncomingDeadline } from '@/features/documents/incomingDeadline.ts'

export default function IncomingAssignmentHistory({
  documentId,
}: {
  documentId: number
}) {
  const history = useFetch(
    useCallback(
      (signal: AbortSignal) => documentsApi.history(documentId, signal),
      [documentId],
    ),
  )
  if (history.loading) return <p role="status">Loading assignment history…</p>
  if (history.error !== undefined)
    return (
      <p role="alert">
        Unable to load assignment history.{' '}
        <Button onClick={history.retry}>Retry history</Button>
      </p>
    )
  const events = (history.data ?? [])
    .filter((event) => event.incomingAction)
    .sort(
      (a, b) =>
        Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id - a.id,
    )
  if (!events.length) return <p>No assignment history yet.</p>
  return (
    <ol
      aria-label="Assignment history"
      className="divide-y divide-stroke rounded-xl border border-stroke px-5"
    >
      {events.map((event) => {
        const label =
          event.incomingAction === 'assign'
            ? event.assigneeName
              ? `Assigned to ${event.assigneeName}`
              : 'Assigned for processing'
            : event.incomingAction === 'accept'
              ? 'Work accepted'
              : event.incomingAction === 'complete'
                ? 'Work completed'
                : 'Incoming document registered'
        return (
          <li key={event.id} className="space-y-2 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-medium">{label}</p>
              <DocumentStatusBadge status={event.toStatus} />
            </div>
            <p className="text-sm text-neutral-400">
              {event.actorName} · {formatIncomingDeadline(event.occurredAt)}
            </p>
            {event.dueAt && (
              <p className="text-sm text-neutral-400">
                Due {formatIncomingDeadline(event.dueAt)}
              </p>
            )}
            {event.note && (
              <p className="whitespace-pre-wrap break-words">{event.note}</p>
            )}
          </li>
        )
      })}
    </ol>
  )
}
