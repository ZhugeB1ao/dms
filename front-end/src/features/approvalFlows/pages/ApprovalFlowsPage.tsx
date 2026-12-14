import { useCallback, useRef, useState } from 'react'
import {
  approvalFlowApi,
  type ApprovalLevel,
} from '@/features/approvalFlows/api/approvalFlowApi.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { usersApi } from '@/features/users/api/usersApi.ts'
import { getApiErrorMessage } from '@/shared/api/http.ts'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'

const MAX_LEVELS = 10

async function loadOptions(signal: AbortSignal) {
  // shortcut: the first 50 accounts of each role; add a search box if there are more
  const accounts = (role: 'MANAGER' | 'ADMIN') =>
    usersApi
      .list({ role, active: true, page: 0, size: 50 }, signal)
      .then((page) => page.content)
  const [types, departments, managers, admins] = await Promise.all([
    categoryApi.listActive('DOC_TYPE', signal),
    departmentApi.listActive(signal),
    accounts('MANAGER'),
    accounts('ADMIN'),
  ])
  const managed = new Set(managers.map((m) => m.departmentId))
  return {
    types,
    departments: departments.map((d) => ({
      id: d.id,
      name: d.name,
      hasManager: managed.has(d.id),
    })),
    approvers: [...managers, ...admins].map((a) => ({
      id: a.id,
      name: `${a.username} (${a.role === 'ADMIN' ? 'Admin' : 'Manager'})`,
    })),
  }
}
type Options = Awaited<ReturnType<typeof loadOptions>>

export default function ApprovalFlowsPage() {
  const options = useFetch(loadOptions)
  const [docTypeId, setDocTypeId] = useState('')
  return (
    <section className="p-6 sm:p-10 min-w-0 max-w-4xl">
      <h1 className="mt-3 mb-3 text-3xl">Approval flows</h1>
      <p className="mb-6 text-sm text-neutral-400">
        A document type without levels uses single-level approval: the author
        picks the reviewer. Changes do not affect documents already being
        approved.
      </p>
      {options.error !== undefined ? (
        <p role="alert">
          Unable to load the approval settings.{' '}
          <Button onClick={options.retry}>Retry</Button>
        </p>
      ) : !options.data ? (
        <p role="status">Loading…</p>
      ) : options.data.types.length === 0 ? (
        <p>No document types yet. Create one under Categories.</p>
      ) : (
        <>
          <FormField name="docType" label="Document type">
            <Select
              id="docType"
              value={docTypeId}
              onChange={(e) => setDocTypeId(e.target.value)}
            >
              <option value="">Choose a document type</option>
              {options.data.types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Select>
          </FormField>
          {docTypeId && (
            <Flow
              key={docTypeId}
              docTypeId={Number(docTypeId)}
              options={options.data}
            />
          )}
        </>
      )}
    </section>
  )
}

function Flow({ docTypeId, options }: { docTypeId: number; options: Options }) {
  const saved = useFetch(
    useCallback(
      (signal: AbortSignal) => approvalFlowApi.get(docTypeId, signal),
      [docTypeId],
    ),
  )
  if (saved.error !== undefined)
    return (
      <p role="alert" className="mt-6">
        Unable to load the levels.{' '}
        <Button onClick={saved.retry}>Retry levels</Button>
      </p>
    )
  if (!saved.data)
    return (
      <p role="status" className="mt-6">
        Loading levels…
      </p>
    )
  return (
    <LevelForm docTypeId={docTypeId} initial={saved.data} options={options} />
  )
}

type Row = { key: number; kind: 'department' | 'user'; id: string }

function LevelForm({
  docTypeId,
  initial,
  options,
}: {
  docTypeId: number
  initial: ApprovalLevel[]
  options: Options
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    initial.map((level, key) => ({
      key,
      kind: level.userId ? 'user' : 'department',
      id: String(level.userId ?? level.departmentId),
    })),
  )
  const nextKey = useRef(initial.length)
  const [configured, setConfigured] = useState(initial.length > 0)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  function problem({ kind, id }: Row) {
    if (!id) return tried ? 'Choose who approves this level.' : ''
    if (kind === 'user')
      return options.approvers.some((a) => String(a.id) === id)
        ? ''
        : 'This person can no longer approve. Choose an active Manager or Admin.'
    return options.departments.some((d) => String(d.id) === id && d.hasManager)
      ? ''
      : 'This department has no active Manager.'
  }

  function change(next: Row[]) {
    setRows(next)
    setNotice('')
    setError('')
  }
  const update = (index: number, patch: Partial<Row>) =>
    change(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  function move(index: number, by: -1 | 1) {
    const next = [...rows]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    change(next)
  }

  async function save() {
    setTried(true)
    if (rows.some((row) => !row.id || problem(row))) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      if (rows.length) {
        await approvalFlowApi.save(
          docTypeId,
          rows.map(({ kind, id }) =>
            kind === 'user'
              ? { userId: Number(id) }
              : { departmentId: Number(id) },
          ),
        )
        setNotice('Approval flow saved.')
      } else {
        await approvalFlowApi.remove(docTypeId)
        setNotice('This type now uses single-level approval.')
      }
      setConfigured(rows.length > 0)
      setTried(false)
    } catch (caught) {
      setError(getApiErrorMessage(caught, 'Unable to save the approval flow.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset disabled={busy} className="mt-6 flex flex-col gap-4 min-w-0">
      {rows.length === 0 && (
        <p>
          {configured
            ? 'No levels left. Save to use single-level approval.'
            : 'This type uses single-level approval now.'}
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const level = index + 1
          const message = problem(row)
          const choices =
            row.kind === 'user'
              ? options.approvers
              : options.departments.map((d) => ({
                  id: d.id,
                  name: d.hasManager ? d.name : `${d.name} (no active Manager)`,
                }))
          return (
            <li
              key={row.key}
              className="rounded-xl border border-neutral-800 p-4"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium w-16">Level {level}</span>
                <Select
                  aria-label={`Level ${level} approver type`}
                  value={row.kind}
                  onChange={(e) =>
                    update(index, {
                      kind: e.target.value as Row['kind'],
                      id: '',
                    })
                  }
                >
                  <option value="department">Department managers</option>
                  <option value="user">Specific person</option>
                </Select>
                <Select
                  aria-label={`Level ${level} approver`}
                  aria-invalid={Boolean(message)}
                  aria-describedby={
                    message ? `level-${row.key}-error` : undefined
                  }
                  value={row.id}
                  onChange={(e) => update(index, { id: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {row.id && !choices.some((c) => String(c.id) === row.id) && (
                    <option value={row.id}>Unavailable (#{row.id})</option>
                  )}
                  {choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
                </Select>
                <span className="flex gap-2 ml-auto">
                  <Button
                    variant="secondary"
                    aria-label={`Move level ${level} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label={`Move level ${level} down`}
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label={`Remove level ${level}`}
                    onClick={() => change(rows.filter((r) => r !== row))}
                  >
                    Remove
                  </Button>
                </span>
              </div>
              {message && (
                <p id={`level-${row.key}-error`} className="field-error mt-2">
                  {message}
                </p>
              )}
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          disabled={rows.length >= MAX_LEVELS}
          onClick={() =>
            change([
              ...rows,
              { key: nextKey.current++, kind: 'department', id: '' },
            ])
          }
        >
          Add level
        </Button>
        {(rows.length > 0 || configured) && (
          <Button onClick={() => void save()}>
            {busy
              ? 'Saving…'
              : rows.length
                ? 'Save flow'
                : 'Save as single-level approval'}
          </Button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </fieldset>
  )
}
