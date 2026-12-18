import { useCallback, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import Button from '@/shared/components/Button.tsx'
import { ConfirmDeactivateDialog } from '@/shared/components/CrudPageLayout.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { templatesApi, type DocumentTemplate } from '../api/templatesApi.ts'
import TemplateDialog from '../components/TemplateDialog.tsx'
import { useDocumentMutation } from '../hooks/useDocumentMutation.ts'

async function loadCategories(signal: AbortSignal) {
  const categories = await categoryApi.listActive(undefined, signal)
  return categories.filter((item) => item.isActive)
}

export default function TemplatesPage() {
  const { user } = useAuth()
  const admin = !!user?.roles.includes('ADMIN')
  const navigate = useNavigate()
  const list = useFetch(
    useCallback(
      (signal: AbortSignal) => templatesApi.list(admin, signal),
      [admin],
    ),
  )
  const categories = useFetch(loadCategories)
  const canEdit =
    categories.data &&
    ['DOC_TYPE', 'URGENCY', 'CONFIDENTIALITY'].every((type) =>
      categories.data?.some((item) => item.type === type),
    )
  const mutation = useDocumentMutation()
  const [editor, setEditor] = useState<{ item?: DocumentTemplate }>()
  const [target, setTarget] = useState<DocumentTemplate>()
  const [notice, setNotice] = useState('')
  const confirm = useRef<HTMLDialogElement>(null)

  function openEditor(item?: DocumentTemplate) {
    setNotice('')
    mutation.setError('')
    setEditor({ item })
  }
  function closeConfirm() {
    confirm.current?.close()
    setTarget(undefined)
    mutation.setError('')
  }
  function changeStatus(item: DocumentTemplate) {
    void mutation.run(
      (signal) => templatesApi.setActive(item.id, !item.active, signal),
      () => {
        closeConfirm()
        setNotice(
          item.active ? 'Template deactivated.' : 'Template reactivated.',
        )
        list.retry()
      },
    )
  }

  return (
    <section className="min-w-0 p-6 sm:p-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="mt-3 text-3xl">Templates</h1>
          <p className="mt-2 text-sm text-neutral-400">
            Create a draft with the template’s details and attached file.
          </p>
        </div>
        {admin && (
          <Button
            disabled={!canEdit || mutation.busy}
            onClick={() => openEditor()}
          >
            New template
          </Button>
        )}
      </div>
      {(categories.error !== undefined ||
        (admin && !categories.loading && !canEdit)) && (
        <p role="alert">
          {categories.error !== undefined
            ? 'Category names are unavailable.'
            : 'Active document types, urgency and confidentiality options are required to edit templates.'}{' '}
          <Button onClick={categories.retry}>Retry categories</Button>
        </p>
      )}
      {list.error !== undefined && (
        <p role="alert">
          Unable to load templates.{' '}
          <Button onClick={list.retry}>Retry templates</Button>
        </p>
      )}
      {list.loading && <p role="status">Loading templates…</p>}
      {notice && <p role="status">{notice}</p>}
      {mutation.error && !target && <p role="alert">{mutation.error}</p>}
      {list.data?.length === 0 && (
        <p className="rounded-xl border border-emphasis/10 p-6 text-neutral-400">
          No templates available.
        </p>
      )}
      {list.data?.map((group) => (
        <section className="mt-6" key={group.docTypeId}>
          <h2 className="mb-3 text-xl">
            {categories.data?.find((entry) => entry.id === group.docTypeId)
              ?.name ?? 'Document type #' + group.docTypeId}
          </h2>
          <ul className="grid gap-3">
            {group.templates.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emphasis/10 bg-neutral-900 p-5"
              >
                <div className="min-w-0 flex-1 basis-64 break-words">
                  <h3 className="font-medium">
                    {item.name}
                    {!item.active && ' (Inactive)'}
                  </h3>
                  <p className="my-1 text-sm text-neutral-300">
                    {item.summary}
                  </p>
                  <p className="text-xs text-neutral-400">
                    {item.direction === 'INTERNAL' ? 'Internal' : 'Outgoing'}
                    {item.fileName && ' · ' + item.fileName}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {admin && (
                    <>
                      <Button
                        variant="secondary"
                        aria-label={'Edit ' + item.name}
                        disabled={mutation.busy || !canEdit}
                        onClick={() => openEditor(item)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={mutation.busy}
                        aria-label={
                          (item.active ? 'Deactivate ' : 'Reactivate ') +
                          item.name
                        }
                        onClick={() => {
                          mutation.setError('')
                          setNotice('')
                          if (!item.active) {
                            changeStatus(item)
                            return
                          }
                          setTarget(item)
                          confirm.current?.showModal()
                        }}
                      >
                        {item.active ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </>
                  )}
                  {item.active && (
                    <Button
                      aria-label={'Use ' + item.name}
                      disabled={mutation.busy}
                      onClick={() => {
                        setNotice('')
                        void mutation.run(
                          (signal) => templatesApi.createDraft(item.id, signal),
                          (id) =>
                            void navigate('/documents/' + id, {
                              state: { editDraftId: id },
                            }),
                          ({ status, message }) => {
                            if (status === 404 || status === 409) {
                              list.retry()
                              return 'This template is no longer available. Choose another template.'
                            }
                            if (status === undefined || status >= 500)
                              return 'Could not confirm draft creation. Check Documents before trying again.'
                            if (status === 400 || status === 422)
                              return 'This template has invalid details. Ask an administrator to update it.'
                            return message
                          },
                        )
                      }}
                    >
                      Use template
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {admin && editor && categories.data && (
        <TemplateDialog
          item={editor.item}
          options={categories.data}
          onClose={() => setEditor(undefined)}
          onSaved={() => {
            setNotice(editor.item ? 'Template saved.' : 'Template created.')
            setEditor(undefined)
            list.retry()
          }}
        />
      )}
      {admin && (
        <ConfirmDeactivateDialog
          confirmModalRef={confirm}
          confirmTitleId="deactivate-template"
          title="Deactivate template?"
          description={
            <>
              Users will no longer be able to create drafts from{' '}
              <strong>{target?.name}</strong>. Existing drafts will stay
              available.
            </>
          }
          submitting={mutation.busy}
          confirmLabel="Confirm deactivation"
          errorMessage={mutation.error}
          onClose={closeConfirm}
          onConfirm={() => {
            if (target) changeStatus(target)
          }}
        />
      )}
    </section>
  )
}
