import type { DocumentDetail } from '@/features/documents/types.ts'
import FormField from '@/shared/components/FormField.tsx'
import IncomingFormDialog from '@/features/documents/components/incoming/IncomingFormDialog.tsx'

export default function CompleteIncomingTaskDialog({
  document,
  onClose,
  onConflict,
  onComplete,
}: {
  document: DocumentDetail
  onClose: () => void
  onConflict: (message: string) => void
  onComplete: (result: string, signal: AbortSignal) => Promise<void>
}) {
  return (
    <IncomingFormDialog
      title="Complete task"
      submitLabel="Save and complete"
      onClose={onClose}
      onConflict={onConflict}
      validate={(data): Record<string, string> =>
        String(data.get('result')).trim()
          ? {}
          : { result: 'Enter a processing result.' }
      }
      onSave={(data, signal) =>
        onComplete(String(data.get('result')).trim(), signal)
      }
    >
      {(errors) => (
        <>
          <p className="text-sm text-neutral-400">
            Enter the processing result to mark this task as completed.
          </p>
          <div className="rounded-lg border border-stroke p-3">
            <p>{document.summary}</p>
            <p className="text-sm text-neutral-400">
              {document.incoming?.originalNumber}
            </p>
          </div>
          <FormField
            name="result"
            label="Processing result"
            error={errors.result}
            required
          >
            <textarea
              id="result"
              name="result"
              rows={4}
              required
              autoFocus
              aria-invalid={Boolean(errors.result)}
              aria-describedby={errors.result ? 'result-error' : undefined}
            />
          </FormField>
        </>
      )}
    </IncomingFormDialog>
  )
}
