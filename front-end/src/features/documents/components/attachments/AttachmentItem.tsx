import Button from '@/shared/components/Button.tsx'
import {
  formatFileSize,
  isOcrSupportedMime,
  isPreviewableMime,
} from '@/features/documents/api/attachmentsApi.ts'
import AttachmentVersionsPanel from '@/features/documents/components/attachments/AttachmentVersionsPanel.tsx'
import type { DocumentAttachment } from '@/features/documents/types.ts'

export interface AttachmentItemProps {
  documentId: number
  file: DocumentAttachment
  versionsOpen: boolean
  canManage: boolean
  receivedOnly: boolean
  busy: boolean
  ocrSubmittingId: number | null
  onPreview: (file: DocumentAttachment) => void
  onRunOcr: (file: DocumentAttachment) => void
  onViewOcr: (file: DocumentAttachment) => void
  onDownload: (file: DocumentAttachment) => void
  onToggleVersions: (fileGroupId: string) => void
  onReplace: (file: DocumentAttachment) => void
  onDelete: (file: DocumentAttachment) => void
}

export default function AttachmentItem({
  documentId,
  file,
  versionsOpen,
  canManage,
  receivedOnly,
  busy,
  ocrSubmittingId,
  onPreview,
  onRunOcr,
  onViewOcr,
  onDownload,
  onToggleVersions,
  onReplace,
  onDelete,
}: AttachmentItemProps) {
  const ocrSupported = isOcrSupportedMime(file.mimeType)

  return (
    <li className="rounded-xl border border-neutral-800 p-4 break-words">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{file.fileName}</p>
            <span className="rounded-full border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300">
              v{file.versionNo}
            </span>
            {ocrSupported && file.ocrStatus === 'PENDING' && (
              <span className="rounded-full border border-amber-700/70 bg-amber-950/50 px-2 py-0.5 text-xs text-amber-300">
                OCR queued…
              </span>
            )}
            {ocrSupported && file.ocrStatus === 'DONE' && (
              <span className="rounded-full border border-emerald-700/70 bg-emerald-950/50 px-2 py-0.5 text-xs text-emerald-300">
                OCR ready
              </span>
            )}
            {ocrSupported && file.ocrStatus === 'FAILED' && (
              <span className="rounded-full border border-red-700/70 bg-red-950/50 px-2 py-0.5 text-xs text-red-300">
                OCR failed
              </span>
            )}
          </div>
          <p className="text-sm text-neutral-400">
            {formatFileSize(file.fileSize)} · {file.mimeType}
          </p>
          <p className="text-sm text-neutral-400">
            User #{file.uploadedBy} ·{' '}
            <time dateTime={file.uploadedAt}>
              {new Date(file.uploadedAt).toLocaleString('en-GB')}
            </time>
          </p>
          {ocrSupported && file.ocrStatus === 'PENDING' && (
            <progress
              aria-label={`OCR progress for ${file.fileName}`}
              className="mt-1 h-1.5 w-48 accent-emerald-400"
            />
          )}
          {ocrSupported && file.ocrStatus === 'FAILED' && file.ocrError && (
            <p className="text-xs text-red-300">{file.ocrError}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isPreviewableMime(file.mimeType) && (
            <Button variant="secondary" onClick={() => onPreview(file)}>
              Preview
            </Button>
          )}
          {ocrSupported &&
            (!file.ocrStatus ? (
              !receivedOnly && (
                <Button
                  variant="secondary"
                  disabled={ocrSubmittingId === file.id}
                  onClick={() => onRunOcr(file)}
                >
                  {ocrSubmittingId === file.id ? 'Queueing…' : 'Run OCR'}
                </Button>
              )
            ) : file.ocrStatus === 'PENDING' ? (
              <Button variant="secondary" disabled>
                Running OCR…
              </Button>
            ) : file.ocrStatus === 'DONE' ? (
              <>
                <Button variant="secondary" onClick={() => onViewOcr(file)}>
                  View OCR
                </Button>
                {!receivedOnly && (
                  <Button
                    variant="secondary"
                    disabled={ocrSubmittingId === file.id}
                    onClick={() => onRunOcr(file)}
                  >
                    Re-run OCR
                  </Button>
                )}
              </>
            ) : (
              <>
                {!receivedOnly && (
                  <Button
                    variant="secondary"
                    disabled={ocrSubmittingId === file.id}
                    onClick={() => onRunOcr(file)}
                  >
                    Retry OCR
                  </Button>
                )}
                <Button variant="secondary" onClick={() => onViewOcr(file)}>
                  View error
                </Button>
              </>
            ))}
          <Button variant="secondary" onClick={() => onDownload(file)}>
            Download
          </Button>
          {!receivedOnly && (
            <Button
              variant="secondary"
              aria-expanded={versionsOpen}
              onClick={() => onToggleVersions(file.fileGroupId)}
            >
              Versions
            </Button>
          )}
          {canManage && (
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => onReplace(file)}
              >
                Replace
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => onDelete(file)}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      </div>
      {versionsOpen && (
        <AttachmentVersionsPanel
          documentId={documentId}
          attachmentId={file.id}
          onPreview={onPreview}
          onDownload={onDownload}
        />
      )}
    </li>
  )
}
