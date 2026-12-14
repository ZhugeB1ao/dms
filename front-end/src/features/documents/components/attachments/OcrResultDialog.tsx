import { useEffect, useId, useRef, useState } from 'react'
import Button from '@/shared/components/Button.tsx'
import { CopyIcon } from '@/shared/components/Icons.tsx'
import {
  attachmentsApi,
  formatFileSize,
} from '@/features/documents/api/attachmentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import type {
  AttachmentImage,
  AttachmentOcrResult,
  OcrStatus,
} from '@/features/documents/types.ts'

export interface OcrResultDialogProps {
  documentId: number
  attachmentId: number
  fileName: string
  fileSize: number
  ocrStatus: OcrStatus | null
  canUseAsSummary?: boolean
  retrying?: boolean
  onClose: () => void
  onRetry?: () => void
  onUseAsSummary?: (text: string) => void
}

function statusBadge(status: OcrStatus | null) {
  switch (status) {
    case 'DONE':
      return {
        label: 'OCR ready',
        className: 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300',
      }
    case 'PENDING':
      return {
        label: 'OCR queued…',
        className: 'border-amber-700/70 bg-amber-950/50 text-amber-300',
      }
    case 'FAILED':
      return {
        label: 'OCR failed',
        className: 'border-red-700/70 bg-red-950/50 text-red-300',
      }
    default:
      return {
        label: 'Not run',
        className: 'border-neutral-700 bg-neutral-900 text-neutral-300',
      }
  }
}

export default function OcrResultDialog({
  documentId,
  attachmentId,
  fileName,
  fileSize,
  ocrStatus,
  canUseAsSummary = false,
  retrying = false,
  onClose,
  onRetry,
  onUseAsSummary,
}: OcrResultDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  const copyTimerRef = useRef<number | undefined>(undefined)

  const [result, setResult] = useState<AttachmentOcrResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [images, setImages] = useState<AttachmentImage[]>([])
  const [imagesError, setImagesError] = useState<string | null>(null)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleClose = () => {
      if (!dialog.open) onCloseRef.current()
    }
    dialog.addEventListener('close', handleClose)
    if (!dialog.open) dialog.showModal()

    let removeFallback: (() => void) | undefined
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (event: PointerEvent) => {
        const rect = dialog.getBoundingClientRect()
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
      }
      let pressedOutside = false
      const onPointerDown = (event: PointerEvent) => {
        pressedOutside = outside(event)
      }
      const onPointerUp = (event: PointerEvent) => {
        if (pressedOutside && outside(event)) dialog.close()
        pressedOutside = false
      }
      dialog.addEventListener('pointerdown', onPointerDown)
      dialog.addEventListener('pointerup', onPointerUp)
      removeFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown)
        dialog.removeEventListener('pointerup', onPointerUp)
      }
    }

    return () => {
      dialog.removeEventListener('close', handleClose)
      removeFallback?.()
      if (dialog.open) dialog.close()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    attachmentsApi
      .getOcr(documentId, attachmentId, controller.signal)
      .then((fresh) => {
        if (!controller.signal.aborted) {
          setResult(fresh)
          setLoading(false)
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setError(documentError(caught).message)
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [documentId, attachmentId, ocrStatus])

  const effectiveStatus = result?.ocrStatus ?? ocrStatus
  const badge = statusBadge(effectiveStatus)
  const extractedText = result?.ocrText?.trim() ?? ''
  const hasText = Boolean(extractedText)

  useEffect(() => {
    setImages([])
    setImagesError(null)
    if (effectiveStatus !== 'DONE') return
    const controller = new AbortController()
    attachmentsApi
      .getImages(documentId, attachmentId, controller.signal)
      .then((fresh) => {
        if (!controller.signal.aborted) setImages(fresh)
      })
      .catch((caught) => {
        if (!controller.signal.aborted)
          setImagesError(documentError(caught).message)
      })
    return () => controller.abort()
  }, [documentId, attachmentId, effectiveStatus])

  function handleCopyText() {
    if (!extractedText) return
    void navigator.clipboard?.writeText(extractedText)
    setCopied(true)
    if (copyTimerRef.current !== undefined) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <dialog
      ref={dialogRef}
      className="preview-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-800 pb-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={titleId} className="text-lg font-semibold break-words">
                {fileName}
              </h2>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs ${badge.className}`}
              >
                {badge.label}
              </span>
            </div>
            <p className="text-sm text-neutral-400">
              {formatFileSize(fileSize)}
              {result?.ocrUpdatedAt &&
                ` · Updated ${new Date(result.ocrUpdatedAt).toLocaleString('en-GB')}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {effectiveStatus === 'DONE' && hasText && (
              <Button variant="secondary" onClick={handleCopyText}>
                <CopyIcon />
                {copied ? 'Copied!' : 'Copy text'}
              </Button>
            )}
            {canUseAsSummary &&
              onUseAsSummary &&
              effectiveStatus === 'DONE' &&
              hasText && (
                <Button
                  variant="primary"
                  onClick={() => onUseAsSummary(extractedText)}
                >
                  Use as summary
                </Button>
              )}
            {onRetry && effectiveStatus !== 'PENDING' && (
              <Button
                variant="secondary"
                disabled={retrying || loading}
                onClick={onRetry}
              >
                {retrying
                  ? 'Queueing…'
                  : effectiveStatus === 'FAILED'
                    ? 'Retry OCR'
                    : effectiveStatus === 'DONE'
                      ? 'Re-run OCR'
                      : 'Run OCR'}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => dialogRef.current?.close()}
            >
              Close
            </Button>
          </div>
        </div>

        {loading ? (
          <p role="status" className="text-sm text-neutral-400">
            Loading OCR result…
          </p>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200"
          >
            {error}
          </div>
        ) : effectiveStatus === 'PENDING' ? (
          <div className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950 p-5">
            <progress
              aria-label="OCR processing"
              className="w-full accent-emerald-400"
            />
            <p role="status" className="text-sm text-neutral-300">
              OCR is running in the background… This view will update
              automatically when complete.
            </p>
          </div>
        ) : effectiveStatus === 'FAILED' ? (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-red-800 bg-red-950/40 p-4 text-sm text-red-200"
          >
            <p className="font-medium">
              {result?.ocrError || 'OCR extraction failed.'}
            </p>
            <p className="text-red-300/90">Original file is intact.</p>
          </div>
        ) : effectiveStatus === 'DONE' ? (
          <div className="max-h-[60dvh] min-h-[200px] space-y-4 overflow-y-auto rounded-lg border border-neutral-800 bg-neutral-950 p-4">
            {hasText ? (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-neutral-200">
                {extractedText}
              </pre>
            ) : (
              <p className="text-sm text-neutral-400">
                No text was detected in this file.
              </p>
            )}
            {imagesError && (
              <p role="alert" className="text-sm text-red-200">
                Unable to load pictures: {imagesError}
              </p>
            )}
            {images.length > 0 && (
              <ul
                aria-label="Pictures in this file"
                className="grid grid-cols-2 gap-3 sm:grid-cols-3"
              >
                {images.map((image) => (
                  <li key={image.imageNo} className="space-y-1">
                    <a href={image.url} target="_blank" rel="noreferrer">
                      <img
                        src={image.url}
                        alt={`Picture ${image.imageNo} from page ${image.pageNo}`}
                        className="h-32 w-full rounded border border-neutral-800 object-contain"
                      />
                    </a>
                    <p className="text-xs text-neutral-400">
                      Page {image.pageNo} · {formatFileSize(image.fileSize)} ·{' '}
                      <a
                        className="text-link"
                        href={image.downloadUrl}
                        rel="noreferrer"
                      >
                        Download
                      </a>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-sm text-neutral-400">
            OCR has not been run for this attachment yet.
          </p>
        )}
      </div>
    </dialog>
  )
}
