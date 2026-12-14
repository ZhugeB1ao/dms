import { useEffect, useRef, type FormEvent } from 'react'
import type { CategoryItem } from '@/features/categories/api/categoryApi.ts'
import { CrudFormDialog } from '@/shared/components/CrudPageLayout.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { ACCEPT_ATTR, validateClientFile } from '../api/attachmentsApi.ts'
import { templatesApi, type DocumentTemplate } from '../api/templatesApi.ts'
import { useDocumentMutation } from '../hooks/useDocumentMutation.ts'

const fields = [
  ['docTypeId', 'Document type', 'DOC_TYPE'],
  ['urgencyId', 'Urgency', 'URGENCY'],
  ['confidentialityId', 'Confidentiality', 'CONFIDENTIALITY'],
] as const

export default function TemplateDialog({
  item,
  options,
  onClose,
  onSaved,
}: {
  item?: DocumentTemplate
  options: CategoryItem[]
  onClose: () => void
  onSaved: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const mutation = useDocumentMutation()
  useEffect(() => {
    const trigger = document.activeElement
    const el = dialog.current
    el?.showModal()
    return () => {
      el?.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const name = String(values.get('name')).trim()
    const summary = String(values.get('summary')).trim()
    const direction = values.get('direction')
    for (const field of form.querySelectorAll('input[type="text"],textarea')) {
      if (
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement
      ) {
        field.setCustomValidity(field.value.trim() ? '' : 'Enter a value.')
      }
    }
    if (!form.reportValidity()) {
      form
        .querySelector<HTMLElement>(
          'input:invalid,select:invalid,textarea:invalid',
        )
        ?.focus()
      mutation.setError('Complete all required fields.')
      return
    }
    if (direction !== 'OUTGOING' && direction !== 'INTERNAL') return
    const upload = form.querySelector<HTMLInputElement>('input[type="file"]')
    const file = upload?.files?.[0]
    const issue = file && validateClientFile(file)
    if (issue) {
      mutation.setError(issue)
      upload?.focus()
      return
    }
    const input = {
      name,
      summary,
      docTypeId: Number(values.get('docTypeId')),
      urgencyId: Number(values.get('urgencyId')),
      confidentialityId: Number(values.get('confidentialityId')),
    }
    void mutation.run(
      (signal) =>
        templatesApi.save(item?.id, { ...input, direction }, file, signal),
      onSaved,
      ({ status, message }) => {
        if (status === 503)
          return 'The template service is unavailable. Your changes are still in this form.'
        if (status === 404 || status === 409)
          return 'This template has changed or was removed. Reload templates before editing.'
        return message
      },
    )
  }

  return (
    <CrudFormDialog
      modalRef={dialog}
      titleId="template-title"
      title={item ? 'Edit template' : 'New template'}
      formKey={String(item?.id ?? 'new')}
      isCreate={!item}
      onClose={onClose}
      onSubmit={submit}
      submitting={mutation.busy}
      modalMessage={mutation.error}
    >
      <fieldset disabled={mutation.busy} className="grid min-w-0 gap-4">
        <FormField name="name" label="Name" required>
          <input
            id="name"
            name="name"
            type="text"
            required
            maxLength={255}
            defaultValue={item?.name}
          />
        </FormField>
        <FormField name="direction" label="Direction" required>
          <Select
            id="direction"
            name="direction"
            required
            defaultValue={item?.direction ?? 'OUTGOING'}
          >
            <option value="OUTGOING">Outgoing</option>
            <option value="INTERNAL">Internal</option>
          </Select>
        </FormField>
        {fields.map(([key, label, type]) => {
          const items = options.filter((entry) => entry.type === type)
          const value = item?.[key]
          const available = items.some((entry) => entry.id === value)
          return (
            <FormField key={key} name={key} label={label} required>
              <Select
                name={key}
                id={key}
                required
                defaultValue={available ? value : ''}
              >
                <option value="">
                  {value && !available
                    ? 'Inactive option — choose a replacement'
                    : 'Choose an option'}
                </option>
                {items.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </Select>
            </FormField>
          )
        })}
        <FormField name="summary" label="Summary" required>
          <textarea
            id="summary"
            name="summary"
            required
            rows={3}
            maxLength={2000}
            defaultValue={item?.summary}
          />
        </FormField>
        <FormField name="file" label="Template file">
          <input id="file" name="file" type="file" accept={ACCEPT_ATTR} />
          {item?.fileName && (
            <p className="break-all text-sm">
              Leave blank to keep {item.fileName}.
            </p>
          )}
        </FormField>
      </fieldset>
    </CrudFormDialog>
  )
}
