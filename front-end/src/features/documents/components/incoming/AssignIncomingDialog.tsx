import { useCallback } from 'react'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import { incomingDeadlineInput } from '@/features/documents/incomingDeadline.ts'
import type {
  DocumentDetail,
  IncomingCommand,
  IncomingProcessing,
} from '@/features/documents/types.ts'
import IncomingFormDialog from '@/features/documents/components/incoming/IncomingFormDialog.tsx'

export default function AssignIncomingDialog({
  document,
  reassign = false,
  onClose,
  onConflict,
  onAssign,
}: {
  document: DocumentDetail & { incoming: IncomingProcessing }
  reassign?: boolean
  onClose: () => void
  onConflict: (message: string) => void
  onAssign: (
    input: Extract<IncomingCommand, { action: 'assign' }>,
    signal: AbortSignal,
  ) => Promise<void>
}) {
  const { id, incoming, departmentName } = document
  const assignees = useFetch(
    useCallback(
      (signal: AbortSignal) => incomingDocumentsApi.listAssignees(id, signal),
      [id],
    ),
  )
  return (
    <IncomingFormDialog
      title={reassign ? 'Reassign processing' : 'Assign for processing'}
      submitLabel={reassign ? 'Reassign document' : 'Assign document'}
      onClose={onClose}
      onConflict={onConflict}
      disabled={!assignees.data?.length}
      validate={(data): Record<string, string> => {
        const instructions = String(data.get('instructions') ?? '').trim()
        return !instructions || instructions.length > 1000
          ? { instructions: 'Enter instructions of 1–1,000 characters.' }
          : {}
      }}
      onSave={(data, signal) =>
        onAssign(
          {
            action: 'assign',
            version: document.version,
            assigneeId: Number(data.get('assigneeId')),
            dueAt: `${data.get('dueAt')}:00+07:00`,
            instructions: String(data.get('instructions')).trim(),
          },
          signal,
        )
      }
    >
      {(errors) => (
        <>
          <p className="text-sm text-neutral-400">
            Select an employee from {departmentName} and add instructions.
          </p>
          <div className="rounded-lg border border-stroke p-3">
            <p>{document.summary}</p>
            <p className="text-sm text-neutral-400">
              {incoming.originalNumber}
            </p>
          </div>
          {assignees.loading && <p role="status">Loading employees…</p>}
          {assignees.error !== undefined && (
            <p role="alert">
              Unable to load employees.{' '}
              <Button onClick={assignees.retry}>Retry employees</Button>
            </p>
          )}
          {assignees.data?.length === 0 && (
            <p role="status">
              There are no eligible employees in this department.
            </p>
          )}
          <FormField
            name="assigneeId"
            label="Assignee"
            required
            error={errors.assigneeId}
          >
            <Select
              id="assigneeId"
              name="assigneeId"
              defaultValue=""
              required
              autoFocus
              aria-invalid={Boolean(errors.assigneeId)}
              aria-describedby={
                errors.assigneeId ? 'assigneeId-error' : undefined
              }
            >
              <option value="">Choose an employee</option>
              {assignees.data?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            name="dueAt"
            label="Due date"
            required
            error={errors.dueAt}
          >
            <input
              id="dueAt"
              name="dueAt"
              type="datetime-local"
              required
              min={`${incoming.receivedDate}T00:00`}
              defaultValue={incomingDeadlineInput(incoming.dueAt)}
              aria-invalid={Boolean(errors.dueAt)}
              aria-describedby={errors.dueAt ? 'dueAt-error' : undefined}
            />
          </FormField>
          <FormField
            name="instructions"
            label="Instructions"
            required
            error={errors.instructions}
          >
            <textarea
              id="instructions"
              name="instructions"
              rows={4}
              maxLength={1000}
              required
              aria-invalid={Boolean(errors.instructions)}
              aria-describedby={
                errors.instructions ? 'instructions-error' : undefined
              }
            />
          </FormField>
        </>
      )}
    </IncomingFormDialog>
  )
}
