import { useEffect, useRef, useState, type FormEvent } from 'react'
import Button from '@/shared/components/Button.tsx'
import { ConfirmDeactivateDialog } from '@/shared/components/CrudPageLayout.tsx'
import { formatFileSize } from '@/features/documents/api/attachmentsApi.ts'
import {
  FILE_ACCEPT,
  fileError,
  filesApi,
  validateFile,
  type FileOcrStatus,
  type StoredFile,
} from '@/features/files/api/filesApi.ts'

const statuses: Record<FileOcrStatus, [label: string, className: string]> = {
  PENDING: ['Queued', 'border-amber-700/70 bg-amber-950/50 text-amber-300'],
  PROCESSING: [
    'Processing…',
    'border-amber-700/70 bg-amber-950/50 text-amber-300',
  ],
  COMPLETED: [
    'Done',
    'border-emerald-700/70 bg-emerald-950/50 text-emerald-300',
  ],
  FAILED: ['Failed', 'border-red-700/70 bg-red-950/50 text-red-300'],
}
const inProgress = (file: StoredFile) =>
  file.ocrStatus === 'PENDING' || file.ocrStatus === 'PROCESSING'

// The server sends local time without a zone and its container runs in UTC.
const uploadedAt = (value: string) =>
  new Date(
    /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`,
  ).toLocaleString('en-GB')

function TextDialog({
  file,
  onClose,
}: {
  file: StoredFile
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    filesApi.getText(file.id, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setText(value)
      },
      (caught) => {
        if (!controller.signal.aborted) setError(fileError(caught))
      },
    )
    return () => controller.abort()
  }, [file.id])
  useEffect(() => {
    ref.current?.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="preview-dialog"
      aria-labelledby="file-text-title"
      onClose={onClose}
    >
      <div className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2
            id="file-text-title"
            className="text-lg font-semibold break-words"
          >
            {file.title}
          </h2>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-200">
            {error}
          </p>
        ) : text === null ? (
          <p role="status">Loading text…</p>
        ) : (
          <pre className="max-h-[60dvh] overflow-y-auto whitespace-pre-wrap font-sans text-sm">
            {text || 'No text was found in this file.'}
          </pre>
        )}
      </div>
    </dialog>
  )
}

export default function FilesPage() {
  const [files, setFiles] = useState<StoredFile[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState<number | 'upload' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [textTarget, setTextTarget] = useState<StoredFile | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<StoredFile | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const confirmRef = useRef<HTMLDialogElement>(null)
  const reload = () => setVersion((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    async function load() {
      try {
        const fresh = await filesApi.list(controller.signal)
        if (controller.signal.aborted) return
        setFiles(fresh)
        setLoadError('')
        // Follow OCR until nothing is in flight.
        if (fresh.some(inProgress)) timer = window.setTimeout(load, 3000)
      } catch (caught) {
        if (!controller.signal.aborted) setLoadError(fileError(caught))
      }
    }
    void load()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [version])

  useEffect(() => {
    if (deleteTarget) confirmRef.current?.showModal()
  }, [deleteTarget])

  async function run(
    id: number | 'upload',
    action: () => Promise<unknown>,
    success: string,
    onError = setError,
  ) {
    setBusy(id)
    setError('')
    setNotice('')
    onError('')
    try {
      await action()
      setNotice(success)
      reload()
      return true
    } catch (caught) {
      onError(fileError(caught))
      return false
    } finally {
      setBusy(null)
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const file = (form.elements.namedItem('file') as HTMLInputElement)
      .files?.[0]
    const invalid = validateFile(file)
    if (invalid) {
      setNotice('')
      setError(invalid)
      return
    }
    const title = String(new FormData(form).get('title') ?? '').trim()
    if (
      await run(
        'upload',
        () => filesApi.upload(file!, title),
        `Uploaded "${file!.name}".`,
      )
    )
      form.reset()
  }

  return (
    <section className="p-6 sm:p-10 min-w-0">
      <div className="max-w-[1440px] mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            File library
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Files the AI assistant can search. Each upload is read by OCR, then
            indexed.
          </p>
        </div>

        <form
          onSubmit={upload}
          noValidate
          className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-800 p-4"
        >
          <label className="user-field max-w-full">
            <span className="field-label">File (max 100 MB)</span>
            <input name="file" type="file" accept={FILE_ACCEPT} />
          </label>
          <label className="user-field basis-[220px] flex-1">
            <span className="field-label">Title (optional)</span>
            <input name="title" maxLength={255} />
          </label>
          <Button type="submit" disabled={busy !== null}>
            {busy === 'upload' ? 'Uploading…' : 'Upload'}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-sm text-red-200">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-emerald-300">
            {notice}
          </p>
        )}
        {loadError && (
          <p role="alert" className="text-sm text-red-200">
            {loadError} <Button onClick={reload}>Try again</Button>
          </p>
        )}

        {!files ? (
          !loadError && <p role="status">Loading files…</p>
        ) : files.length === 0 ? (
          <p className="text-neutral-400">No files yet.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Files table"
            className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-950"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Size</th>
                  <th scope="col">OCR status</th>
                  <th scope="col">Uploaded</th>
                  <th scope="col" className="text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => {
                  const [label, className] = statuses[file.ocrStatus]
                  const disabled = busy !== null
                  return (
                    <tr key={file.id}>
                      <td>
                        <p className="font-medium break-words">{file.title}</p>
                        <p className="text-xs text-neutral-400 break-words">
                          {file.originalFileName}
                        </p>
                      </td>
                      <td className="whitespace-nowrap text-neutral-400">
                        {formatFileSize(file.fileSize)}
                      </td>
                      <td>
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${className}`}
                        >
                          {label}
                        </span>
                        {file.ocrStatus === 'FAILED' && file.ocrError && (
                          <p className="max-w-xs text-xs text-red-300 break-words">
                            {file.ocrError}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs text-neutral-400">
                        {uploadedAt(file.uploadDate)}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          {file.ocrStatus === 'COMPLETED' && (
                            <>
                              <Button
                                variant="secondary"
                                onClick={() => setTextTarget(file)}
                              >
                                View text
                              </Button>
                              <Button
                                variant="secondary"
                                disabled={disabled}
                                onClick={() =>
                                  void run(
                                    file.id,
                                    () => filesApi.reindex(file.id),
                                    `Sent "${file.title}" to be indexed again.`,
                                  )
                                }
                              >
                                Re-index
                              </Button>
                            </>
                          )}
                          {!inProgress(file) && (
                            <Button
                              variant="secondary"
                              disabled={disabled}
                              onClick={() =>
                                void run(
                                  file.id,
                                  () => filesApi.runOcr(file.id),
                                  `OCR queued for "${file.title}".`,
                                )
                              }
                            >
                              Re-run OCR
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            disabled={disabled}
                            onClick={() =>
                              void run(
                                file.id,
                                () => filesApi.download(file),
                                `Downloaded "${file.originalFileName}".`,
                              )
                            }
                          >
                            Download
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={disabled}
                            onClick={() => {
                              setDeleteError('')
                              setDeleteTarget(file)
                            }}
                          >
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {textTarget && (
        <TextDialog file={textTarget} onClose={() => setTextTarget(null)} />
      )}
      {deleteTarget && (
        <ConfirmDeactivateDialog
          confirmModalRef={confirmRef}
          confirmTitleId="delete-file-title"
          title="Delete file?"
          description={`"${deleteTarget.title}" will be removed from the library and from the AI assistant. This cannot be undone.`}
          errorMessage={deleteError}
          submitting={busy === deleteTarget.id}
          confirmLabel="Delete file"
          pendingLabel="Deleting…"
          onClose={() => setDeleteTarget(null)}
          onConfirm={() =>
            void run(
              deleteTarget.id,
              () => filesApi.remove(deleteTarget.id),
              `Deleted "${deleteTarget.title}".`,
              setDeleteError,
            ).then((done) => done && setDeleteTarget(null))
          }
        />
      )}
    </section>
  )
}
