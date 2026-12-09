import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { CrudFormDialog } from '@/shared/components/CrudPageLayout.tsx'
import { documentError } from '@/features/documents/api/documentErrors.ts'

type Errors = Record<string, string>

export default function IncomingFormDialog({
  title,
  submitLabel,
  disabled,
  onClose,
  onSave,
  onConflict,
  validate,
  children,
}: {
  title: string
  submitLabel: string
  disabled?: boolean
  onClose: () => void
  onSave: (data: FormData, signal: AbortSignal) => Promise<void>
  onConflict?: (message: string) => void
  validate?: (data: FormData) => Errors
  children: (fields: Errors) => ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | null>(null)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [fields, setFields] = useState<Errors>({})
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      request.current?.abort()
      dialog.close()
    }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || disabled) return
    const form = event.currentTarget
    const data = new FormData(form)
    const errors = validate?.(data) ?? {}
    for (const element of form.elements) {
      if (
        (element instanceof HTMLInputElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement) &&
        element.name &&
        !errors[element.name] &&
        (!element.validity.valid || (element.required && !element.value.trim()))
      )
        errors[element.name] = 'Enter a valid value.'
    }
    function showErrors(nextFields: Errors, nextMessage: string) {
      setMessage(nextMessage)
      setFields(nextFields)
      requestAnimationFrame(() => {
        const field = Array.from(form.elements).find(
          (element) =>
            element instanceof HTMLElement &&
            Object.hasOwn(nextFields, element.getAttribute('name') ?? ''),
        )
        if (field instanceof HTMLElement) field.focus()
      })
    }
    if (Object.keys(errors).length) {
      showErrors(errors, 'Check the fields below.')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    setFields({})
    try {
      await onSave(data, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = documentError(error)
        if (onConflict && [403, 404, 409].includes(failure.status ?? 0))
          onConflict(failure.message)
        else showErrors(failure.fields, failure.message)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <CrudFormDialog
      modalRef={ref}
      titleId={titleId}
      title={title}
      formKey={title}
      modalMessage={message}
      submitting={busy}
      isCreate={false}
      submitDisabled={disabled}
      submitLabel={submitLabel}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
        {children(fields)}
      </fieldset>
    </CrudFormDialog>
  )
}
