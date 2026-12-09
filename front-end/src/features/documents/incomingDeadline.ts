import type { DocumentSummary } from '@/features/documents/types.ts'

const deadlineFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
})

export function formatIncomingDeadline(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : deadlineFormat.format(date)
}

export function incomingDeadlineInput(value: string) {
  return new Date(Date.parse(value) + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16)
}

export function isIncomingOverdue(
  doc: Pick<DocumentSummary, 'incoming' | 'status'>,
  now = Date.now(),
) {
  return (
    !!doc.incoming &&
    ['NEW', 'ASSIGNED', 'PROCESSING'].includes(doc.status) &&
    Date.parse(doc.incoming.dueAt) < now
  )
}
