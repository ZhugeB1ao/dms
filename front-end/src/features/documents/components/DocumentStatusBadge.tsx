import {
  documentStatuses,
  incomingStatuses,
} from '@/features/documents/types.ts'

const statuses: Record<string, string> = {
  ...documentStatuses,
  ...incomingStatuses,
}
const incomingColors: Record<string, string> = {
  NEW: 'text-sky-200 bg-sky-950/50',
  ASSIGNED: 'text-violet-200 bg-violet-950/50',
  PROCESSING: 'text-amber-200 bg-amber-950/50',
  COMPLETED: 'text-emerald-200 bg-emerald-950/50',
}

export default function DocumentStatusBadge({
  status,
  overdue = false,
}: {
  status: string
  overdue?: boolean
}) {
  const color =
    status === 'DRAFT'
      ? 'text-amber-200 bg-amber-950/50'
      : status === 'READY_TO_PUBLISH' ||
          status === 'PENDING_APPROVAL' ||
          status === 'PENDING_PUBLICATION'
        ? 'text-sky-200 bg-sky-950/50'
        : status === 'PUBLISHED'
          ? 'text-emerald-200 bg-emerald-950/50'
          : status === 'REJECTED' || status === 'RECALLED'
            ? 'text-red-200 bg-red-950/50'
            : 'text-neutral-300 bg-neutral-800'
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex rounded-full px-3 py-1 text-xs whitespace-nowrap ${Object.hasOwn(incomingColors, status) ? incomingColors[status] : color}`}
      >
        {Object.hasOwn(statuses, status) ? statuses[status] : 'Unknown'}
      </span>
      {overdue && (
        <span className="rounded-full bg-red-950/50 px-2 py-1 text-xs text-red-200">
          Overdue
        </span>
      )}
    </span>
  )
}
