import { useCallback, type ComponentProps } from 'react'
import { CrudFormDialog } from '@/shared/components/CrudPageLayout.tsx'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { approvalFlowApi } from '@/features/approvalFlows/api/approvalFlowApi.ts'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'

export default function SubmitForApprovalDialog({
  documentId,
  documentTypeId,
  reviewerError,
  ...form
}: Omit<ComponentProps<typeof CrudFormDialog>, 'children'> & {
  documentId: number
  documentTypeId: number
  reviewerError?: string
}) {
  const { data, loading, error, retry } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        Promise.all([
          approvalFlowApi.get(documentTypeId, signal),
          // with levels configured, these are the people of level 1
          documentWorkflowApi.reviewers(documentId, signal),
        ]).then(([levels, reviewers]) => ({ levels, reviewers })),
      [documentId, documentTypeId],
    ),
  )
  const reviewers = data?.reviewers
  const levels = data?.levels.length ?? 0
  return (
    <CrudFormDialog
      {...form}
      submitDisabled={form.submitDisabled || !reviewers?.length}
    >
      {loading && <p role="status">Loading reviewers…</p>}
      {error !== undefined && (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>Retry reviewers</Button>
        </p>
      )}
      {reviewers?.length === 0 && (
        <p>
          {levels
            ? 'Nobody can approve the first level of this document. Ask an Admin to change the approval flow.'
            : 'No eligible reviewers for this document.'}
        </p>
      )}
      {!!reviewers?.length && levels > 0 && (
        <>
          <input type="hidden" name="route" value="levels" />
          <p>
            This document type has {levels} approval{' '}
            {levels === 1 ? 'level' : 'levels'}. It goes to level 1:{' '}
            {reviewers.map((reviewer) => reviewer.name).join(', ')}.
          </p>
        </>
      )}
      {!!reviewers?.length && levels === 0 && (
        <FormField
          name="reviewerId"
          label="Reviewer"
          error={reviewerError}
          required
        >
          <Select
            id="reviewerId"
            name="reviewerId"
            required
            autoFocus
            aria-invalid={Boolean(reviewerError)}
            aria-describedby={reviewerError ? 'reviewerId-error' : undefined}
          >
            <option value="">Choose a reviewer</option>
            {reviewers.map((reviewer) => (
              <option key={reviewer.id} value={reviewer.id}>
                {reviewer.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </CrudFormDialog>
  )
}
