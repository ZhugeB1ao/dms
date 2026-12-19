import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import Button from '@/shared/components/Button.tsx'
import { ConfirmDeactivateDialog } from '@/shared/components/CrudPageLayout.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import {
  attachmentsApi,
  validateClientFile,
} from '@/features/documents/api/attachmentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import AttachmentItem from '@/features/documents/components/attachments/AttachmentItem.tsx'
import AttachmentPreviewDialog from '@/features/documents/components/attachments/AttachmentPreviewDialog.tsx'
import AttachmentUploadZone from '@/features/documents/components/attachments/AttachmentUploadZone.tsx'
import OcrResultDialog from '@/features/documents/components/attachments/OcrResultDialog.tsx'
import type {
  AttachmentSignedUrl,
  DocumentAttachment,
} from '@/features/documents/types.ts'

interface PreviewState {
  attachment: DocumentAttachment
  signedUrl: AttachmentSignedUrl | null
  loading: boolean
  error: string | null
}

export default function DocumentAttachmentsTab({
  documentId,
  canManage,
  canAdd = canManage,
  receivedOnly = false,
  onUseOcrSummary,
}: {
  documentId: number
  canManage: boolean
  canAdd?: boolean
  receivedOnly?: boolean
  onUseOcrSummary?: (text: string) => void
}) {
  const { data, error, loading, retry, setData } = useFetch(
    useCallback(
      (signal: AbortSignal) => attachmentsApi.list(documentId, signal),
      [documentId],
    ),
  )

  const uploadInputId = useId()
  const confirmTitleId = useId()
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const replaceTargetRef = useRef<DocumentAttachment | null>(null)
  const confirmModalRef = useRef<HTMLDialogElement>(null)
  const mutationControllerRef = useRef<AbortController | null>(null)
  const presignControllerRef = useRef<AbortController | null>(null)
  const downloadControllerRef = useRef<AbortController | null>(null)
  const ocrControllerRef = useRef<AbortController | null>(null)
  const currentListRef = useRef(data)
  const setDataRef = useRef(setData)
  setDataRef.current = setData

  const [dragActive, setDragActive] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [ocrSubmittingId, setOcrSubmittingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(
    () => new Set(),
  )
  const [deleteTarget, setDeleteTarget] = useState<DocumentAttachment | null>(
    null,
  )
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined)
  const [previewState, setPreviewState] = useState<PreviewState | null>(null)
  const [ocrDialogTarget, setOcrDialogTarget] =
    useState<DocumentAttachment | null>(null)

  const busy = uploading || deleting
  const hasPendingOcr = Boolean(
    data?.some((file) => file.ocrStatus === 'PENDING'),
  )

  useEffect(() => {
    currentListRef.current = data
  }, [data])

  useEffect(() => {
    return () => {
      mutationControllerRef.current?.abort()
      presignControllerRef.current?.abort()
      downloadControllerRef.current?.abort()
      ocrControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!hasPendingOcr) return
    let timer: number | undefined
    const controller = new AbortController()
    const poll = async () => {
      try {
        const fresh = await attachmentsApi.list(documentId, controller.signal)
        if (controller.signal.aborted) return
        setDataRef.current(fresh)
        if (fresh.some((file) => file.ocrStatus === 'PENDING')) {
          timer = window.setTimeout(() => void poll(), 2000)
        }
      } catch {
        if (!controller.signal.aborted) {
          timer = window.setTimeout(() => void poll(), 2000)
        }
      }
    }
    timer = window.setTimeout(() => void poll(), 2000)
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [documentId, hasPendingOcr])

  async function runUpload(file: File, target?: DocumentAttachment) {
    if (mutationControllerRef.current) return
    const validationError = validateClientFile(file)
    if (validationError) {
      setActionError(validationError)
      setStatusMessage(null)
      return
    }
    const controller = new AbortController()
    mutationControllerRef.current = controller
    setUploading(true)
    setUploadProgress(null)
    setActionError(null)
    setStatusMessage(null)
    try {
      const options = {
        signal: controller.signal,
        onProgress: (percent: number) => {
          if (!controller.signal.aborted) setUploadProgress(percent)
        },
      }
      if (target) {
        const replaced = await attachmentsApi.replace(
          documentId,
          target.id,
          file,
          options,
        )
        if (controller.signal.aborted) return
        setData(
          (currentListRef.current ?? []).map((item) =>
            item.id === target.id ? replaced : item,
          ),
        )
        setStatusMessage(
          `Replaced "${target.fileName}" with "${replaced.fileName}" (v${replaced.versionNo}).`,
        )
      } else {
        const created = await attachmentsApi.upload(documentId, file, options)
        if (controller.signal.aborted) return
        setData([created, ...(currentListRef.current ?? [])])
        setStatusMessage(`Uploaded "${created.fileName}".`)
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        setActionError(documentError(caught).message)
      }
    } finally {
      if (mutationControllerRef.current === controller) {
        mutationControllerRef.current = null
      }
      if (!controller.signal.aborted) {
        setUploading(false)
        setUploadProgress(null)
      }
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) void runUpload(file)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (!busy) setDragActive(true)
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragActive(false)
    if (busy) return
    const file = event.dataTransfer?.files?.[0]
    if (file) void runUpload(file)
  }

  function triggerReplace(file: DocumentAttachment) {
    if (busy) return
    replaceTargetRef.current = file
    replaceInputRef.current?.click()
  }

  function handleReplaceChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    const target = replaceTargetRef.current
    replaceTargetRef.current = null
    event.currentTarget.value = ''
    if (file && target) void runUpload(file, target)
  }

  async function openPreview(file: DocumentAttachment) {
    presignControllerRef.current?.abort()
    const controller = new AbortController()
    presignControllerRef.current = controller
    setPreviewState({
      attachment: file,
      signedUrl: null,
      loading: true,
      error: null,
    })
    try {
      const signedUrl = await attachmentsApi.getUrl(
        documentId,
        file.id,
        'inline',
        controller.signal,
      )
      if (
        controller.signal.aborted ||
        presignControllerRef.current !== controller
      )
        return
      setPreviewState({
        attachment: file,
        signedUrl,
        loading: false,
        error: null,
      })
    } catch (caught) {
      if (
        controller.signal.aborted ||
        presignControllerRef.current !== controller
      )
        return
      setPreviewState({
        attachment: file,
        signedUrl: null,
        loading: false,
        error: documentError(caught).message,
      })
    } finally {
      if (presignControllerRef.current === controller) {
        presignControllerRef.current = null
      }
    }
  }

  function closePreview() {
    presignControllerRef.current?.abort()
    presignControllerRef.current = null
    setPreviewState(null)
  }

  async function handleDownload(file: DocumentAttachment, fromPreview = false) {
    downloadControllerRef.current?.abort()
    const controller = new AbortController()
    downloadControllerRef.current = controller
    if (fromPreview) {
      setPreviewState((prev) => (prev ? { ...prev, error: null } : prev))
    } else {
      setActionError(null)
    }
    try {
      const signed = await attachmentsApi.getUrl(
        documentId,
        file.id,
        'attachment',
        controller.signal,
      )
      if (
        controller.signal.aborted ||
        downloadControllerRef.current !== controller
      )
        return
      const container = fromPreview
        ? (window.document.querySelector('dialog[open]') ??
          window.document.body)
        : window.document.body
      const link = window.document.createElement('a')
      link.href = signed.url
      link.download = file.fileName
      link.rel = 'noopener noreferrer'
      container.appendChild(link)
      link.click()
      link.remove()
    } catch (caught) {
      if (
        !controller.signal.aborted &&
        downloadControllerRef.current === controller
      ) {
        const message = documentError(caught).message
        if (fromPreview) {
          setPreviewState((prev) => (prev ? { ...prev, error: message } : prev))
        } else {
          setActionError(message)
        }
      }
    } finally {
      if (downloadControllerRef.current === controller) {
        downloadControllerRef.current = null
      }
    }
  }

  function toggleVersions(fileGroupId: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(fileGroupId)) next.delete(fileGroupId)
      else next.add(fileGroupId)
      return next
    })
  }

  function openDeleteDialog(file: DocumentAttachment) {
    if (mutationControllerRef.current) return
    setDeleteError(undefined)
    setDeleteTarget(file)
    if (!confirmModalRef.current?.open) confirmModalRef.current?.showModal()
  }

  function closeDeleteDialog() {
    if (deleting) return
    if (confirmModalRef.current?.open) confirmModalRef.current.close()
    setDeleteTarget(null)
    setDeleteError(undefined)
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || mutationControllerRef.current) return
    const target = deleteTarget
    const controller = new AbortController()
    mutationControllerRef.current = controller
    setDeleting(true)
    setDeleteError(undefined)
    setActionError(null)
    setStatusMessage(null)
    try {
      await attachmentsApi.remove(documentId, target.id, controller.signal)
      if (controller.signal.aborted) return
      setData(
        (currentListRef.current ?? []).filter(
          (item) => item.fileGroupId !== target.fileGroupId,
        ),
      )
      setExpandedGroups((prev) => {
        const next = new Set(prev)
        next.delete(target.fileGroupId)
        return next
      })
      if (previewState?.attachment.fileGroupId === target.fileGroupId) {
        closePreview()
      }
      if (ocrDialogTarget?.fileGroupId === target.fileGroupId) {
        setOcrDialogTarget(null)
      }
      if (confirmModalRef.current?.open) confirmModalRef.current.close()
      setDeleteTarget(null)
      setStatusMessage(`Deleted "${target.fileName}".`)
    } catch (caught) {
      if (!controller.signal.aborted) {
        setDeleteError(documentError(caught).message)
      }
    } finally {
      if (mutationControllerRef.current === controller) {
        mutationControllerRef.current = null
      }
      if (!controller.signal.aborted) setDeleting(false)
    }
  }

  async function handleRunOcr(file: DocumentAttachment) {
    if (ocrControllerRef.current) return
    const controller = new AbortController()
    ocrControllerRef.current = controller
    setOcrSubmittingId(file.id)
    setActionError(null)
    setStatusMessage(null)
    try {
      const queued = await attachmentsApi.runOcr(
        documentId,
        file.id,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const nextList = (currentListRef.current ?? []).map((item) =>
        item.id === file.id
          ? {
              ...item,
              ocrStatus: queued.ocrStatus,
              ocrError: queued.ocrError,
              ocrUpdatedAt: queued.ocrUpdatedAt,
            }
          : item,
      )
      setDataRef.current(nextList)
      setStatusMessage(`OCR queued for "${file.fileName}".`)
    } catch (caught) {
      if (!controller.signal.aborted) {
        setActionError(documentError(caught).message)
      }
    } finally {
      if (ocrControllerRef.current === controller) {
        ocrControllerRef.current = null
      }
      if (!controller.signal.aborted) {
        setOcrSubmittingId(null)
      }
    }
  }

  const activeOcrAttachment = ocrDialogTarget
    ? (data?.find((item) => item.id === ocrDialogTarget.id) ?? ocrDialogTarget)
    : null

  return (
    <div className="space-y-5">
      <AttachmentUploadZone
        uploadInputId={uploadInputId}
        replaceInputRef={replaceInputRef}
        canAdd={canAdd}
        busy={busy}
        dragActive={dragActive}
        uploading={uploading}
        uploadProgress={uploadProgress}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onFileChange={handleFileChange}
        onReplaceChange={handleReplaceChange}
      />

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200"
        >
          {actionError}
        </div>
      )}

      {statusMessage && (
        <p role="status" className="text-sm text-emerald-300">
          {statusMessage}
        </p>
      )}

      {loading ? (
        <p role="status">Loading attachments…</p>
      ) : error ? (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>Retry attachments</Button>
        </p>
      ) : data?.length ? (
        <ul aria-label="Attachments" className="space-y-4">
          {data.map((file) => (
            <AttachmentItem
              key={file.id}
              documentId={documentId}
              file={file}
              versionsOpen={expandedGroups.has(file.fileGroupId)}
              canManage={canManage}
              receivedOnly={receivedOnly}
              busy={busy}
              ocrSubmittingId={ocrSubmittingId}
              onPreview={(target) => void openPreview(target)}
              onRunOcr={(target) => void handleRunOcr(target)}
              onViewOcr={setOcrDialogTarget}
              onDownload={(target) => void handleDownload(target)}
              onToggleVersions={toggleVersions}
              onReplace={triggerReplace}
              onDelete={openDeleteDialog}
            />
          ))}
        </ul>
      ) : (
        <p>No attachments yet.</p>
      )}

      {previewState && (
        <AttachmentPreviewDialog
          attachment={previewState.attachment}
          signedUrl={previewState.signedUrl}
          loading={previewState.loading}
          error={previewState.error}
          onClose={closePreview}
          onRefreshLink={() => void openPreview(previewState.attachment)}
          onDownload={(file) => void handleDownload(file, true)}
        />
      )}

      {activeOcrAttachment && (
        <OcrResultDialog
          documentId={documentId}
          attachmentId={activeOcrAttachment.id}
          fileName={activeOcrAttachment.fileName}
          fileSize={activeOcrAttachment.fileSize}
          ocrStatus={activeOcrAttachment.ocrStatus ?? null}
          canUseAsSummary={Boolean(canManage && onUseOcrSummary)}
          retrying={ocrSubmittingId === activeOcrAttachment.id}
          onClose={() => setOcrDialogTarget(null)}
          onRetry={
            receivedOnly
              ? undefined
              : () => void handleRunOcr(activeOcrAttachment)
          }
          onUseAsSummary={(text) => {
            setOcrDialogTarget(null)
            onUseOcrSummary?.(text)
          }}
        />
      )}

      {canManage && (
        <ConfirmDeactivateDialog
          confirmModalRef={confirmModalRef}
          confirmTitleId={confirmTitleId}
          title="Delete attachment?"
          description={
            deleteTarget ? (
              <>
                Delete “{deleteTarget.fileName}” and all of its versions? This
                cannot be undone.
              </>
            ) : (
              ''
            )
          }
          errorMessage={deleteError}
          submitting={deleting}
          confirmLabel="Delete file"
          pendingLabel="Deleting…"
          onClose={closeDeleteDialog}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
    </div>
  )
}
