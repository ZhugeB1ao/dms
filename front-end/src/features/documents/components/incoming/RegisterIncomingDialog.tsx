import { useState } from 'react'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { organizationApi } from '@/features/organizations/api/organizationApi.ts'
import {
  ACCEPT_ATTR,
  validateClientFile,
} from '@/features/documents/api/attachmentsApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import type { DocumentDetail } from '@/features/documents/types.ts'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import IncomingFormDialog from '@/features/documents/components/incoming/IncomingFormDialog.tsx'
import '@/features/documents/components/incoming/RegisterIncomingDialog.css'

const loadOptions = (signal: AbortSignal) =>
  Promise.all([
    categoryApi.listActive(undefined, signal),
    departmentApi.listActive(signal),
    organizationApi.listActive(signal),
  ])

export default function RegisterIncomingDialog({
  onClose,
  onRegistered,
}: {
  onClose: () => void
  onRegistered: (doc: DocumentDetail) => void
}) {
  const { user } = useAuth()
  const [file, setFile] = useState<File>()
  const { data, loading, retry } = useFetch(loadOptions)
  const [categories = [], departments = [], organizations = []] = data ?? []
  const department = departments.find(
    ({ id }) => String(id) === user?.departmentId,
  )
  const selects = [
    {
      name: 'sendingOrganizationId',
      label: 'Sending organization',
      options: organizations,
    },
    {
      name: 'documentTypeId',
      label: 'Document type',
      options: categories.filter(({ type }) => type === 'DOC_TYPE'),
    },
    {
      name: 'urgencyId',
      label: 'Urgency',
      options: categories.filter(({ type }) => type === 'URGENCY'),
    },
    {
      name: 'confidentialityId',
      label: 'Confidentiality',
      options: categories.filter(({ type }) => type === 'CONFIDENTIALITY'),
    },
  ]
  return (
    <IncomingFormDialog
      title="Register incoming document"
      submitLabel="Register document"
      onClose={onClose}
      disabled={
        !data || !department || selects.some(({ options }) => !options.length)
      }
      validate={(values) => {
        const error = file ? validateClientFile(file) : null
        const errors: Record<string, string> = error ? { file: error } : {}
        const originalNumber = String(values.get('originalNumber') ?? '').trim()
        const summary = String(values.get('summary') ?? '').trim()
        if (!originalNumber || originalNumber.length > 100)
          errors.originalNumber =
            'Enter an original number of 1–100 characters.'
        if (!summary || summary.length > 2000)
          errors.summary = 'Enter a summary of 1–2,000 characters.'
        if (
          String(values.get('dueAt')).slice(0, 10) <
          String(values.get('receivedDate'))
        )
          errors.dueAt = 'Choose a deadline on or after receipt.'
        return errors
      }}
      onSave={async (values, signal) => {
        const doc = await incomingDocumentsApi.register(
          {
            originalNumber: String(values.get('originalNumber')).trim(),
            sendingOrganizationId: Number(values.get('sendingOrganizationId')),
            receivedDate: String(values.get('receivedDate')),
            dueAt: `${values.get('dueAt')}:00+07:00`,
            summary: String(values.get('summary')).trim(),
            documentTypeId: Number(values.get('documentTypeId')),
            urgencyId: Number(values.get('urgencyId')),
            confidentialityId: Number(values.get('confidentialityId')),
          },
          file,
          signal,
        )
        if (!signal.aborted) onRegistered(doc)
      }}
    >
      {(errors) => {
        const props = (name: string) => ({
          id: name,
          name,
          'aria-invalid': Boolean(errors[name]),
          'aria-describedby': errors[name] ? `${name}-error` : undefined,
        })
        function dropdown({ name, label, options }: (typeof selects)[number]) {
          const error =
            errors[name] ??
            (name === 'sendingOrganizationId'
              ? errors.issuingOrganizationId
              : undefined)
          return (
            <FormField
              key={name}
              name={name}
              label={label}
              error={error}
              required
            >
              <Select
                {...props(name)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${name}-error` : undefined}
                defaultValue=""
                required
              >
                <option value="">Choose an option</option>
                {options.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </FormField>
          )
        }
        return (
          <>
            <p className="text-sm text-neutral-400">
              Save an incoming document already received by your department.
            </p>
            <dl className="incoming-registration grid gap-3 rounded-lg border border-stroke p-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-neutral-400">
                  Responsible department
                </dt>
                <dd>{department?.name ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-400">Registering as</dt>
                <dd>
                  {user?.displayName ?? user?.username} ·{' '}
                  {user?.roles.includes('ADMIN')
                    ? 'Admin'
                    : user?.roles.includes('MANAGER')
                      ? 'Manager'
                      : 'Employee'}
                </dd>
              </div>
            </dl>
            {loading && <p role="status">Loading registration options…</p>}
            {!loading && !data && (
              <p role="alert">
                Unable to load registration options.{' '}
                <Button onClick={retry}>Retry options</Button>
              </p>
            )}
            {data &&
              (!department ||
                selects.some(({ options }) => !options.length)) && (
                <p role="alert">
                  Required registration options are unavailable.
                </p>
              )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                name="originalNumber"
                label="Original document number"
                error={errors.originalNumber}
                required
              >
                <input
                  {...props('originalNumber')}
                  maxLength={100}
                  required
                  autoFocus
                />
              </FormField>
              {dropdown(selects[0])}
              <FormField
                name="receivedDate"
                label="Received date"
                error={errors.receivedDate}
                required
              >
                <input type="date" {...props('receivedDate')} required />
              </FormField>
              <FormField
                name="dueAt"
                label="Processing deadline"
                error={errors.dueAt}
                required
              >
                <input type="datetime-local" {...props('dueAt')} required />
              </FormField>
            </div>
            <FormField
              name="summary"
              label="Summary"
              error={errors.summary}
              required
            >
              <textarea
                {...props('summary')}
                rows={3}
                maxLength={2000}
                required
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-3">
              {selects.slice(1).map(dropdown)}
            </div>
            <FormField name="file" label="Attachment" error={errors.file}>
              <input
                type="file"
                {...props('file')}
                accept={ACCEPT_ATTR}
                onChange={(event) => setFile(event.currentTarget.files?.[0])}
              />
            </FormField>
          </>
        )
      }}
    </IncomingFormDialog>
  )
}
