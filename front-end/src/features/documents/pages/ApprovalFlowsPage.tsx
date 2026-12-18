import { useCallback, useEffect, useRef, useState } from 'react'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import Button from '@/shared/components/Button.tsx'
import Select from '@/shared/components/Select.tsx'
import FormField from '@/shared/components/FormField.tsx'
import { ConfirmDeactivateDialog } from '@/shared/components/CrudPageLayout.tsx'
import { crudRowIconClassName } from '@/shared/components/crudStyles.ts'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  DeleteIcon,
} from '@/shared/components/Icons.tsx'
import {
  approvalFlowsApi,
  type ApprovalLevel,
} from '../api/approvalFlowsApi.ts'
import { useDocumentMutation } from '../hooks/useDocumentMutation.ts'

type Choices = Awaited<ReturnType<typeof approvalFlowsApi.choices>>
function target(level: ApprovalLevel) {
  return level.userId != null
    ? 'user:' + level.userId
    : 'department:' + level.departmentId
}

export default function ApprovalFlowsPage() {
  const choices = useFetch(approvalFlowsApi.choices)
  const [type, setType] = useState(0)
  const mutation = useDocumentMutation()
  return (
    <section className="min-w-0 px-6 pt-6 pb-24 sm:px-10 sm:pt-10 lg:pb-10">
      <h1 className="mb-2 mt-3 text-3xl">Approval flows</h1>
      <p className="mb-6 text-sm text-neutral-400">
        Set the review order for each document type. Changes apply to new
        submissions only.
      </p>
      {choices.loading && <p role="status">Loading reviewers…</p>}
      {choices.error !== undefined && (
        <p role="alert">
          Unable to load reviewer options.{' '}
          <Button onClick={choices.retry}>Retry</Button>
        </p>
      )}
      {choices.data && (
        <>
          <div className="max-w-3xl">
            <FormField name="flow-type" label="Document type">
              <Select
                id="flow-type"
                disabled={mutation.busy}
                value={type || ''}
                onChange={(event) => {
                  mutation.setError('')
                  setType(Number(event.target.value))
                }}
              >
                <option value="">Choose a document type</option>
                {choices.data.types.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          {type > 0 && (
            <FlowEditor
              key={type}
              type={type}
              choices={choices.data}
              mutation={mutation}
            />
          )}
        </>
      )}
    </section>
  )
}

function FlowEditor({
  type,
  choices,
  mutation,
}: {
  type: number
  choices: Choices
  mutation: ReturnType<typeof useDocumentMutation>
}) {
  const flow = useFetch(
    useCallback(
      (signal: AbortSignal) => approvalFlowsApi.get(type, signal),
      [type],
    ),
  )
  const [draft, setDraft] = useState<string[]>()
  const [invalidTarget, setInvalidTarget] = useState<string>()
  useEffect(() => {
    if (!invalidTarget || !draft || mutation.busy) return
    const index = draft.indexOf(invalidTarget)
    if (index >= 0) document.getElementById('level-' + index)?.focus()
  }, [invalidTarget, draft, mutation.busy])
  const [attempted, setAttempted] = useState(false)
  const [notice, setNotice] = useState('')
  const confirm = useRef<HTMLDialogElement>(null)
  if (flow.loading) return <p role="status">Loading approval flow…</p>
  if (!flow.data)
    return (
      <p role="alert">
        Unable to load this flow. <Button onClick={flow.retry}>Retry</Button>
      </p>
    )
  const levels = draft ?? flow.data.map(target)
  const options = new Map<string, ApprovalLevel>()
  for (const d of choices.departments)
    options.set('department:' + d.id, { departmentId: d.id })
  for (const u of choices.users) options.set('user:' + u.id, { userId: u.id })
  const errors = levels.map((value) =>
    options.has(value) && value !== invalidTarget
      ? undefined
      : value
        ? 'This approver is no longer available.'
        : attempted
          ? 'Choose a reviewer or department for this level.'
          : undefined,
  )
  function move(index: number, to: number) {
    const next = levels.slice()
    next[index] = levels[to]
    next[to] = levels[index]
    edit(next)
    document.getElementById('level-' + to)?.focus()
  }
  function edit(next: string[]) {
    setNotice('')
    mutation.setError('')
    setDraft(next)
  }
  function saved(value: ApprovalLevel[]) {
    setInvalidTarget(undefined)
    setAttempted(false)
    flow.setData(value)
    setDraft(undefined)
    setNotice(value.length ? 'Approval flow saved.' : 'Approval flow removed.')
  }
  return (
    <form
      noValidate
      className="mt-6 grid gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        const values = new FormData(event.currentTarget).getAll('level')
        const selected = values.flatMap((key) => options.get(String(key)) ?? [])
        const invalid = levels.findIndex(
          (value) => !options.has(value) || value === invalidTarget,
        )
        if (invalid >= 0) {
          setAttempted(true)
          document.getElementById('level-' + invalid)?.focus()
          return
        }
        if (
          mutation.busy ||
          !selected.length ||
          selected.length !== levels.length
        )
          return
        void mutation.run(
          (signal) => approvalFlowsApi.replace(type, selected, signal),
          saved,
          ({ status, message }) => {
            if (status === 400 || status === 422) {
              // BE identifies a stale reviewer by ID. The same target may occur at several levels.
              const match = /^(user|department)Id (\d+)\b/.exec(message)
              if (match) {
                const value = match[1] + ':' + match[2]
                if (levels.includes(value)) {
                  setInvalidTarget(value)
                  return ''
                }
              }
              return 'Invalid approval flow. ' + message
            }
            if (status === 409)
              return 'The approval flow has changed. Reopen this document type before saving.'
            if (!status || status >= 500)
              return 'Unable to confirm the approval flow was saved. Reopen this document type to check.'
            return message
          },
        )
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-xl">Review levels</h2>
          <span className="text-sm text-hint">
            {levels.length} {levels.length === 1 ? 'level' : 'levels'}
          </span>
        </div>
        <Button
          variant="secondary"
          disabled={mutation.busy || levels.length >= 10}
          onClick={() => edit([...levels, ''])}
        >
          Add level
        </Button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-stroke/80 bg-field/30">
        <table
          className="data-table max-sm:[&_:is(th,td)]:!px-2"
          aria-label="Approval levels table"
        >
          <thead>
            <tr>
              <th scope="col">Level</th>
              <th scope="col">Approver</th>
              <th scope="col" className="text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {!levels.length && (
              <tr>
                <td colSpan={3} className="text-center py-10 text-hint">
                  No levels selected. Add up to 10 reviewers or departments in
                  order.
                </td>
              </tr>
            )}
            {levels.map((value, index) => (
              <tr
                key={index}
                className="transition-colors hover:bg-row-hover/40"
              >
                <td className="w-px whitespace-nowrap sm:w-28">
                  <label
                    htmlFor={'level-' + index}
                    className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-panel text-placeholder"
                  >
                    Level {index + 1}
                  </label>
                </td>
                <td className="sm:min-w-56">
                  <Select
                    id={'level-' + index}
                    name="level"
                    aria-invalid={!!errors[index]}
                    aria-describedby={
                      errors[index] ? 'level-' + index + '-error' : undefined
                    }
                    required
                    disabled={mutation.busy}
                    value={options.has(value) ? value : ''}
                    onChange={(event) =>
                      edit(
                        levels.map((v, i) =>
                          i === index ? event.target.value : v,
                        ),
                      )
                    }
                  >
                    <option value="">
                      {value && !options.has(value)
                        ? 'Unavailable target (' +
                          value +
                          ') — choose a replacement'
                        : 'Choose a reviewer or department'}
                    </option>
                    <optgroup label="Departments">
                      {choices.departments.map((d) => (
                        <option key={d.id} value={'department:' + d.id}>
                          {d.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Reviewers">
                      {choices.users.map((u) => (
                        <option key={u.id} value={'user:' + u.id}>
                          {u.username} ({u.role})
                        </option>
                      ))}
                    </optgroup>
                  </Select>
                  {errors[index] && (
                    <p
                      id={'level-' + index + '-error'}
                      className="field-error"
                      role="alert"
                    >
                      {errors[index]}
                    </p>
                  )}
                </td>
                <td className="text-right">
                  <div className="inline-flex flex-col items-center justify-end gap-2 sm:flex-row sm:gap-1">
                    <Button
                      type="button"
                      variant="icon"
                      className={crudRowIconClassName}
                      disabled={mutation.busy || index === 0}
                      aria-label={'Move level ' + (index + 1) + ' up'}
                      title={'Move level ' + (index + 1) + ' up'}
                      onClick={() => move(index, index - 1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="icon"
                      className={crudRowIconClassName}
                      disabled={mutation.busy || index === levels.length - 1}
                      aria-label={'Move level ' + (index + 1) + ' down'}
                      title={'Move level ' + (index + 1) + ' down'}
                      onClick={() => move(index, index + 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="icon"
                      className={`${crudRowIconClassName} row-action--danger`}
                      disabled={mutation.busy}
                      aria-label={'Remove level ' + (index + 1)}
                      title={'Remove level ' + (index + 1)}
                      onClick={() => edit(levels.filter((_, i) => i !== index))}
                    >
                      <DeleteIcon />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notice && <p role="status">{notice}</p>}
      {mutation.error && <p role="alert">{mutation.error}</p>}
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          disabled={mutation.busy || !levels.length || !draft}
        >
          Save flow
        </Button>
        {draft && (
          <Button
            variant="secondary"
            disabled={mutation.busy}
            onClick={() => {
              setAttempted(false)
              setInvalidTarget(undefined)
              setDraft(undefined)
              mutation.setError('')
            }}
          >
            Discard changes
          </Button>
        )}
        {flow.data.length > 0 && (
          <Button
            variant="secondary"
            disabled={mutation.busy}
            onClick={() => {
              setNotice('')
              mutation.setError('')
              confirm.current?.showModal()
            }}
          >
            Clear flow
          </Button>
        )}
      </div>
      <ConfirmDeactivateDialog
        confirmModalRef={confirm}
        confirmTitleId="clear-flow"
        title="Remove approval flow?"
        description="New submissions will require an individual reviewer until a flow is configured again."
        confirmLabel="Confirm removal"
        pendingLabel="Removing…"
        submitting={mutation.busy}
        errorMessage={mutation.error}
        onClose={() => {
          confirm.current?.close()
          mutation.setError('')
        }}
        onConfirm={() =>
          void mutation.run(
            (signal) => approvalFlowsApi.clear(type, signal),
            () => {
              confirm.current?.close()
              saved([])
            },
          )
        }
      />
    </form>
  )
}
