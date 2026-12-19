import type { ChangeEvent, DragEvent, RefObject } from 'react'
import { ACCEPT_ATTR } from '@/features/documents/api/attachmentsApi.ts'

export interface AttachmentUploadZoneProps {
  uploadInputId: string
  replaceInputRef: RefObject<HTMLInputElement | null>
  canAdd: boolean
  busy: boolean
  dragActive: boolean
  uploading: boolean
  uploadProgress: number | null
  onDragOver: (event: DragEvent<HTMLDivElement>) => void
  onDragLeave: (event: DragEvent<HTMLDivElement>) => void
  onDrop: (event: DragEvent<HTMLDivElement>) => void
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void
  onReplaceChange: (event: ChangeEvent<HTMLInputElement>) => void
}

export default function AttachmentUploadZone({
  uploadInputId,
  replaceInputRef,
  canAdd,
  busy,
  dragActive,
  uploading,
  uploadProgress,
  onDragOver,
  onDragLeave,
  onDrop,
  onFileChange,
  onReplaceChange,
}: AttachmentUploadZoneProps) {
  if (!canAdd) {
    return (
      <p className="text-sm text-neutral-400">This document is read-only.</p>
    )
  }

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`space-y-3 rounded-xl border border-dashed p-5 transition-colors ${
        dragActive
          ? 'border-emerald-400 bg-emerald-950/20'
          : 'border-neutral-700 bg-neutral-950/60'
      }`}
    >
      <div className="space-y-1">
        <label htmlFor={uploadInputId} className="field-label font-medium">
          Upload attachment
        </label>
        <p className="text-xs text-neutral-400">
          Drag and drop a file here or choose a file. Allowed: PDF, PNG, JPG,
          WEBP, DOCX, XLSX (max 10 MB).
        </p>
      </div>
      <input
        id={uploadInputId}
        type="file"
        accept={ACCEPT_ATTR}
        disabled={busy}
        onChange={onFileChange}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={ACCEPT_ATTR}
        tabIndex={-1}
        aria-label="Replace attachment file"
        className="sr-only"
        disabled={busy}
        onChange={onReplaceChange}
      />
      {uploading && (
        <div className="space-y-2">
          <progress
            {...(uploadProgress !== null ? { value: uploadProgress } : {})}
            max={100}
            aria-label="Upload progress"
            className="w-full accent-emerald-400"
          />
          <p role="status" className="text-sm text-neutral-400">
            {uploadProgress !== null
              ? `Uploading… ${uploadProgress}%`
              : 'Uploading…'}
          </p>
        </div>
      )}
    </div>
  )
}
