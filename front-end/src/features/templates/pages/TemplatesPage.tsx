import { useCallback, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { MAX_ATTACHMENT_BYTES } from '@/features/documents/api/attachmentsApi.ts'
import { documentDirections } from '@/features/documents/types.ts'
import {
  templatesApi,
  type DocumentTemplate,
  type TemplateInput,
} from '@/features/templates/api/templatesApi.ts'
import { getApiErrorMessage } from '@/shared/api/http.ts'
import Button from '@/shared/components/Button.tsx'
import {
  ConfirmDeactivateDialog,
  CrudFormDialog,
  CrudHeader,
  CrudRowActions,
  CrudToolbar,
} from '@/shared/components/CrudPageLayout.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { crudFilterClassName } from '@/shared/components/crudStyles.ts'
import { useCrudPage } from '@/shared/hooks/useCrudPage.ts'
import { useFetch } from '@/shared/hooks/useFetch.ts'

// Incoming documents get their number at registration, so no template creates one.
const templateDirections = ['OUTGOING', 'INTERNAL'] as const

const categoryFields = [
  ['docTypeId', 'DOC_TYPE', 'Document type'],
  ['urgencyId', 'URGENCY', 'Urgency'],
  ['confidentialityId', 'CONFIDENTIALITY', 'Confidentiality'],
] as const

const loadCategories = (signal: AbortSignal) =>
  categoryApi.listActive(undefined, signal)

type Payload = { input: TemplateInput; file?: File }

export default function TemplatesPage() {
  const { user } = useAuth()
  const admin = Boolean(user?.roles.includes('ADMIN'))
  const navigate = useNavigate()
  const [typeFilter, setTypeFilter] = useState('')
  // Bumped to refetch after a change the CRUD hook does not make itself.
  const [revision, setRevision] = useState(0)
  const [actionError, setActionError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const busy = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const categories = useFetch(loadCategories)

  const fetchTemplates = useCallback(
    (statusFilter: string, signal: AbortSignal) =>
      templatesApi.list(admin && statusFilter === 'all', signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision only forces a refetch
    [admin, revision],
  )

  const crud = useCrudPage<DocumentTemplate>({
    fetchList: fetchTemplates,
    createItem: (payload, signal) => {
      const { input, file } = payload as Payload
      return templatesApi.create(input, file, signal)
    },
    updateItem: (id, payload, signal) => {
      const { input, file } = payload as Payload
      return templatesApi.update(id, input, file, signal)
    },
    deactivateItem: (id, signal) => templatesApi.setStatus(id, false, signal),
    loadErrorMessage: 'Unable to load templates.',
    deactivateErrorMessage: 'Unable to deactivate this template.',
    // Errors without a field are shown at the top of the form.
    conflictField: 'form',
    conflictDefaultMessage: 'Unable to save this template.',
    preparePayload: (values) => {
      const errors: Record<string, string> = {}
      const name = String(values.name).trim()
      const summary = String(values.summary).trim()
      if (!name) errors.name = 'This field is required.'
      if (!summary) errors.summary = 'This field is required.'
      const file = fileInput.current?.files?.[0]
      if (file && file.size > MAX_ATTACHMENT_BYTES)
        errors.file = 'Choose a file of 10 MB or less.'
      if (Object.keys(errors).length) return { errors }
      const input: TemplateInput = {
        name,
        summary,
        direction: values.direction as TemplateInput['direction'],
        docTypeId: Number(values.docTypeId),
        urgencyId: Number(values.urgencyId),
        confidentialityId: Number(values.confidentialityId),
      }
      return { payload: { input, file } }
    },
  })

  const categoryName = (id: number) =>
    categories.data?.find((c) => c.id === id)?.name ?? `Type #${id}`
  const query = crud.search.trim().toLowerCase()
  const filtered = crud.items.filter(
    (item) =>
      (!typeFilter || item.docTypeId === Number(typeFilter)) &&
      (!query ||
        item.name.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query)),
  )

  async function run(id: number, fallback: string, work: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setBusyId(id)
    setActionError('')
    try {
      await work()
    } catch (error) {
      setActionError(getApiErrorMessage(error, fallback))
      setRevision((n) => n + 1)
    } finally {
      busy.current = false
      setBusyId(null)
    }
  }
  const createDraft = (id: number) =>
    run(id, 'Unable to create a draft from this template.', async () => {
      const draft = await templatesApi.createDraft(id)
      void navigate(`/documents/${draft.id}`, { state: { editDraft: true } })
    })
  const reactivate = (id: number) =>
    run(id, 'Unable to reactivate this template.', async () => {
      await templatesApi.setStatus(id, true)
      setRevision((n) => n + 1)
    })

  const editing = crud.editingItem
  return (
    <section className="p-6 sm:p-10 min-w-0">
      {admin ? (
        <CrudHeader
          title="Templates"
          createLabel="+ Create template"
          onCreate={crud.openCreateModal}
        />
      ) : (
        <h1 className="mt-3 mb-8 text-3xl">Templates</h1>
      )}

      <CrudToolbar
        search={crud.search}
        onSearchChange={crud.setSearch}
        searchAriaLabel="Search templates"
        statusFilter={crud.statusFilter}
        onStatusFilterChange={crud.setStatusFilter}
        statusOptions={admin ? undefined : []}
        resultCount={filtered.length}
        resultNoun={['template', 'templates']}
        error={crud.error}
        extraFilters={
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by type"
            className={crudFilterClassName}
          >
            <option value="">All document types</option>
            {categories.data
              ?.filter((c) => c.type === 'DOC_TYPE')
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        }
      />
      {categories.error !== undefined && (
        <p role="alert" className="mb-4">
          Unable to load categories.{' '}
          <Button onClick={categories.retry}>Retry categories</Button>
        </p>
      )}
      {actionError && (
        <p role="alert" className="mb-4 text-red-300">
          {actionError}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-[#292929]/80 bg-[#121212]/30">
        <table className="data-table" aria-label="Templates table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Document type</th>
              <th scope="col">Direction</th>
              <th scope="col">Template file</th>
              {admin && <th scope="col">Status</th>}
              <th scope="col" className="text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {crud.loading || (filtered.length === 0 && crud.error) ? (
              <tr>
                <td colSpan={6} className="text-center py-10 text-[#8e8e8e]">
                  {crud.loading ? (
                    'Loading templates…'
                  ) : (
                    <Button onClick={() => setRevision((n) => n + 1)}>
                      Retry templates
                    </Button>
                  )}
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-10 text-[#8e8e8e]">
                  No templates found.
                </td>
              </tr>
            ) : (
              filtered.map((item) => (
                <tr
                  key={item.id}
                  className={item.active ? undefined : 'row-inactive'}
                >
                  <td>
                    <span className="block font-medium text-[#f5f5f5]">
                      {item.name}
                    </span>
                    <span className="block max-w-md truncate text-xs text-[#8e8e8e]">
                      {item.summary}
                    </span>
                  </td>
                  <td>{categoryName(item.docTypeId)}</td>
                  <td>{documentDirections[item.direction]}</td>
                  <td className="text-xs">{item.fileName ?? '—'}</td>
                  {admin && <td>{item.active ? 'Active' : 'Inactive'}</td>}
                  <td className="text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      {item.active && (
                        <Button
                          variant="secondary"
                          aria-label={`Use template ${item.name}`}
                          disabled={busyId !== null}
                          onClick={() => void createDraft(item.id)}
                        >
                          {busyId === item.id ? 'Creating…' : 'Use template'}
                        </Button>
                      )}
                      {admin && (
                        <CrudRowActions
                          itemName={item.name}
                          isActive={item.active}
                          onEdit={() => crud.openEditModal(item)}
                          onDeactivate={() => crud.openDeactivateModal(item)}
                          onReactivate={() => void reactivate(item.id)}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {admin && (
        <>
          <CrudFormDialog
            modalRef={crud.modalRef}
            titleId={crud.titleId}
            title={
              crud.dialogMode === 'create' ? 'Create template' : 'Edit template'
            }
            // Selects take their default once, so remount when options arrive.
            formKey={`${crud.dialogMode}-${editing?.id ?? 'new'}-${Boolean(categories.data)}`}
            modalMessage={crud.modalMessage || crud.modalErrors.form}
            submitting={crud.submitting}
            submitDisabled={!categories.data}
            isCreate={crud.dialogMode === 'create'}
            onClose={crud.closeModal}
            onSubmit={crud.handleSubmit}
          >
            <FormField
              name="name"
              label="Template name"
              error={crud.modalErrors.name}
              required
            >
              <input
                id="name"
                name="name"
                required
                maxLength={255}
                defaultValue={editing?.name ?? ''}
                aria-invalid={Boolean(crud.modalErrors.name) || undefined}
              />
            </FormField>
            {categoryFields.map(([field, type, label]) => (
              <FormField
                key={field}
                name={field}
                label={label}
                error={crud.modalErrors[field]}
                required
              >
                <Select
                  id={field}
                  name={field}
                  required
                  defaultValue={editing?.[field] ?? ''}
                  aria-invalid={Boolean(crud.modalErrors[field]) || undefined}
                >
                  <option value="">Choose…</option>
                  {categories.data
                    ?.filter((c) => c.type === type)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </Select>
              </FormField>
            ))}
            <FormField
              name="direction"
              label="Direction"
              error={crud.modalErrors.direction}
              required
            >
              <Select
                id="direction"
                name="direction"
                defaultValue={editing?.direction ?? 'OUTGOING'}
              >
                {templateDirections.map((value) => (
                  <option key={value} value={value}>
                    {documentDirections[value]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField
              name="summary"
              label="Default summary"
              error={crud.modalErrors.summary}
              required
            >
              <textarea
                id="summary"
                name="summary"
                required
                // Same limit as the draft form the new draft is edited in.
                maxLength={1000}
                rows={3}
                defaultValue={editing?.summary ?? ''}
                aria-invalid={Boolean(crud.modalErrors.summary) || undefined}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 p-3"
              />
            </FormField>
            <FormField
              name="file"
              label="Template file"
              error={crud.modalErrors.file}
            >
              <input id="file" name="file" type="file" ref={fileInput} />
              {editing?.fileName && (
                <p className="text-xs text-[#8e8e8e]">
                  Current file: {editing.fileName}. Choose another to replace
                  it.
                </p>
              )}
            </FormField>
          </CrudFormDialog>

          <ConfirmDeactivateDialog
            confirmModalRef={crud.confirmModalRef}
            confirmTitleId={crud.confirmTitleId}
            title="Deactivate template"
            errorMessage={crud.deactivateError}
            submitting={crud.submitting}
            onClose={crud.closeConfirmModal}
            onConfirm={crud.handleConfirmDeactivate}
            description={
              <>
                Deactivate <strong>{crud.deactivatingItem?.name}</strong>?
                Nobody can create new drafts from it; existing drafts are not
                changed.
              </>
            }
          />
        </>
      )}
    </section>
  )
}
