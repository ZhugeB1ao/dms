import { useCallback } from 'react'
import { Link } from 'react-router'
import Button from '@/shared/components/Button.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { outgoingDocumentsApi } from '@/features/documents/api/outgoingDocumentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'

export default function IncomingRepliedBySection({
  documentId,
}: {
  documentId: number
}) {
  const { data, error, loading, retry } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        outgoingDocumentsApi.listLinks(documentId, signal),
      [documentId],
    ),
  )

  const repliedBy = data?.repliedBy ?? []

  return (
    <section
      aria-labelledby="replied-by-heading"
      className="mt-6 rounded-xl border border-neutral-800 p-6 space-y-4"
    >
      <h2 id="replied-by-heading" className="text-lg font-medium">
        Replied by outgoing documents
      </h2>

      {loading ? (
        <p role="status">Loading reply documents…</p>
      ) : error ? (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>Retry replies</Button>
        </p>
      ) : repliedBy.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No outgoing documents reply to this document yet.
        </p>
      ) : (
        <ul aria-label="Replied by outgoing documents" className="space-y-3">
          {repliedBy.map((link) => (
            <li
              key={link.id}
              className="rounded-lg border border-neutral-800/80 p-3 space-y-1"
            >
              <Link
                className="text-link font-medium break-words"
                to={`/documents/${link.sourceDocumentId}`}
              >
                {link.relatedDocument.documentNumber
                  ? `${link.relatedDocument.documentNumber} — `
                  : ''}
                {link.relatedDocument.summary}
              </Link>
              <p className="text-sm text-neutral-400">
                Outgoing document #{link.sourceDocumentId}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
