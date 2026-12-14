import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import {
  categoryApi,
  type CategoryItem,
} from '@/features/categories/api/categoryApi.ts'
import {
  departmentApi,
  type DepartmentItem,
} from '@/features/departments/api/departmentApi.ts'
import {
  organizationApi,
  type OrganizationItem,
} from '@/features/organizations/api/organizationApi.ts'
import DepartmentSelect from '@/features/departments/components/DepartmentSelect.tsx'
import OrganizationSelect from '@/features/organizations/components/OrganizationSelect.tsx'
import { CrudFormDialog } from '@/shared/components/CrudPageLayout.tsx'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { outgoingDocumentsApi } from '@/features/documents/api/outgoingDocumentsApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import type {
  DocumentRecipient,
  RecipientInput,
  RecipientKind,
} from '@/features/documents/types.ts'

type Options = {
  sendMethods: CategoryItem[]
  departments: DepartmentItem[]
  organizations: OrganizationItem[]
}

type Props = {
  documentId: number
  recipient: DocumentRecipient | null
  onClose: () => void
  onSaved: (recipient: DocumentRecipient) => void
}

export default function RecipientFormDialog({
  documentId,
  recipient,
  onClose,
  onSaved,
}: Props) {
  const [kind, setKind] = useState<RecipientKind>(
    recipient?.organizationId ? 'ORGANIZATION' : 'DEPARTMENT',
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<ReturnType<typeof documentError> | null>(
    null,
  )
  const [fields, setFields] = useState<Record<string, string>>({})
  const modalRef = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)

  const loadOptions = useCallback(
    async (signal: AbortSignal): Promise<Options> => {
      const [sendMethods, departments, organizations] = await Promise.all([
        categoryApi.listActive('SEND_METHOD', signal),
        departmentApi.listActive(signal),
        organizationApi.listActive(signal),
      ])
      return { sendMethods, departments, organizations }
    },
    [],
  )
  const lookups = useFetch(loadOptions)

  useEffect(() => {
    const trigger = window.document.activeElement as HTMLElement | null
    const dialog = modalRef.current!
    dialog.showModal()
    return () => {
      pending.current?.abort()
      dialog.close()
      trigger?.focus()
    }
  }, [])

  useLayoutEffect(() => {
    if (submitting) return
    const elements = modalRef.current?.querySelector('form')?.elements ?? []
    const first = Array.from(elements).find(
      (element) =>
        'name' in element && Object.hasOwn(fields, String(element.name)),
    )
    ;(first as HTMLElement | undefined)?.focus()
  }, [fields, submitting])

  const options = lookups.data
  const departments = options
    ? recipient?.departmentId &&
      !options.departments.some((d) => d.id === recipient.departmentId)
      ? [
          ...options.departments,
          {
            id: recipient.departmentId,
            code: 'INACTIVE',
            name: `${recipient.departmentName ?? 'Department'} (inactive)`,
            parentId: null,
            isActive: true,
          },
        ]
      : options.departments
    : []

  const organizations = options
    ? recipient?.organizationId &&
      !options.organizations.some((o) => o.id === recipient.organizationId)
      ? [
          ...options.organizations,
          {
            id: recipient.organizationId,
            name: `${recipient.organizationName ?? 'Organization'} (inactive)`,
            isActive: true,
          },
        ]
      : options.organizations
    : []

  const sendMethods = options
    ? recipient &&
      !options.sendMethods.some((m) => m.id === recipient.sendMethodId)
      ? [
          ...options.sendMethods,
          {
            id: recipient.sendMethodId,
            type: 'SEND_METHOD' as const,
            code: 'INACTIVE',
            name: `${recipient.sendMethodName} (inactive)`,
            isActive: true,
          },
        ]
      : options.sendMethods
    : []

  function switchKind(nextKind: RecipientKind) {
    setKind(nextKind)
    setError(null)
    setFields((prev) => {
      const next = { ...prev }
      delete next.departmentId
      delete next.organizationId
      return next
    })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !options) return
    const form = event.currentTarget
    const data = new FormData(form)
    const nextErrors: Record<string, string> = {}

    const targetField =
      kind === 'DEPARTMENT' ? 'departmentId' : 'organizationId'
    const targetId = Number(data.get(targetField))
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      nextErrors[targetField] =
        kind === 'DEPARTMENT'
          ? 'Select a department.'
          : 'Select an external organization.'
    }

    const sendMethodId = Number(data.get('sendMethodId'))
    if (!Number.isSafeInteger(sendMethodId) || sendMethodId <= 0) {
      nextErrors.sendMethodId = 'Select a delivery method.'
    }

    setFields(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    const payload: RecipientInput = {
      departmentId: kind === 'DEPARTMENT' ? targetId : null,
      organizationId: kind === 'ORGANIZATION' ? targetId : null,
      sendMethodId,
    }

    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    setError(null)
    try {
      const saved = recipient
        ? await outgoingDocumentsApi.updateRecipient(
            documentId,
            recipient.id,
            payload,
            controller.signal,
          )
        : await outgoingDocumentsApi.addRecipient(
            documentId,
            payload,
            controller.signal,
          )
      if (!controller.signal.aborted) onSaved(saved)
    } catch (caught) {
      if (controller.signal.aborted) return
      const failure = documentError(caught)
      setError(failure)
      setFields(failure.fields)
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setSubmitting(false)
      }
    }
  }

  return (
    <CrudFormDialog
      modalRef={modalRef}
      titleId="recipient-form-title"
      title={recipient ? 'Edit recipient' : 'Add recipient'}
      formKey={`${recipient?.id ?? 'new'}-${options ? 'ready' : 'loading'}`}
      modalMessage={
        error && Object.keys(fields).length === 0 ? error.message : undefined
      }
      submitting={submitting}
      isCreate={!recipient}
      submitDisabled={!options}
      submitLabel={recipient ? 'Save' : 'Add recipient'}
      onClose={onClose}
      onSubmit={submit}
    >
      {lookups.loading && <p role="status">Loading recipient options…</p>}
      {lookups.error !== undefined && (
        <p role="alert">
          {documentError(lookups.error).message}{' '}
          <Button type="button" onClick={lookups.retry}>
            Retry options
          </Button>
        </p>
      )}
      {options && (
        <>
          <fieldset className="border-0 p-0 m-0 min-w-0">
            <legend className="text-sm font-semibold mb-2">
              Recipient type
            </legend>
            <div className="flex flex-wrap gap-5">
              <label className="inline-flex items-center gap-2 cursor-pointer text-sm">
                <input
                  type="radio"
                  name="recipientKind"
                  value="DEPARTMENT"
                  checked={kind === 'DEPARTMENT'}
                  onChange={() => switchKind('DEPARTMENT')}
                  className="!w-4 !h-4 !min-h-0 accent-emerald-400"
                />
                <span>Internal</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-sm">
                <input
                  type="radio"
                  name="recipientKind"
                  value="ORGANIZATION"
                  checked={kind === 'ORGANIZATION'}
                  onChange={() => switchKind('ORGANIZATION')}
                  className="!w-4 !h-4 !min-h-0 accent-emerald-400"
                />
                <span>External</span>
              </label>
            </div>
          </fieldset>

          {kind === 'DEPARTMENT' ? (
            <FormField
              name="departmentId"
              label="Department"
              error={fields.departmentId}
              required
            >
              <DepartmentSelect
                id="departmentId"
                name="departmentId"
                items={departments}
                defaultValue={
                  recipient?.departmentId ? String(recipient.departmentId) : ''
                }
                placeholder="Select a department"
                required
                aria-invalid={Boolean(fields.departmentId)}
                aria-describedby={
                  fields.departmentId ? 'departmentId-error' : undefined
                }
              />
            </FormField>
          ) : (
            <FormField
              name="organizationId"
              label="External organization"
              error={fields.organizationId}
              required
            >
              <OrganizationSelect
                id="organizationId"
                name="organizationId"
                items={organizations}
                defaultValue={
                  recipient?.organizationId
                    ? String(recipient.organizationId)
                    : ''
                }
                placeholder="Select an external organization"
                required
                aria-invalid={Boolean(fields.organizationId)}
                aria-describedby={
                  fields.organizationId ? 'organizationId-error' : undefined
                }
              />
            </FormField>
          )}

          <FormField
            name="sendMethodId"
            label="Delivery method"
            error={fields.sendMethodId}
            required
          >
            <Select
              id="sendMethodId"
              name="sendMethodId"
              defaultValue={recipient ? String(recipient.sendMethodId) : ''}
              required
              aria-invalid={Boolean(fields.sendMethodId)}
              aria-describedby={
                fields.sendMethodId ? 'sendMethodId-error' : undefined
              }
            >
              <option value="">Select a delivery method</option>
              {sendMethods.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.name}
                </option>
              ))}
            </Select>
          </FormField>
        </>
      )}
    </CrudFormDialog>
  )
}
