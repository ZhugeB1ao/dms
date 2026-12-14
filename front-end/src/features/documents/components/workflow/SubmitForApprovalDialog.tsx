import { Link } from 'react-router'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import { useCallback, type ComponentProps } from 'react'
import { CrudFormDialog } from '@/shared/components/CrudPageLayout.tsx'
import Button from '@/shared/components/Button.tsx'
import FormField from '@/shared/components/FormField.tsx'
import Select from '@/shared/components/Select.tsx'
import { useFetch } from '@/shared/hooks/useFetch.ts'
import { documentWorkflowApi } from '@/features/documents/api/documentWorkflowApi.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import { env } from '@/config/env.ts'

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
  const { user } = useAuth()
  const { data, loading, error, retry } = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        documentWorkflowApi.submissionOptions(
          documentId,
          documentTypeId,
          signal,
        ),
      [documentId, documentTypeId],
    ),
  )
  return (
    <CrudFormDialog
      {...form}
      submitDisabled={
        form.submitDisabled || (!data?.configured && !data?.reviewers.length)
      }
    >
      {loading && (
        <p role="status">
          {env.mockEnabled ? 'Loading reviewers…' : 'Loading approval flow…'}
        </p>
      )}
      {error !== undefined && (
        <p role="alert">
          {documentError(error).message}{' '}
          <Button onClick={retry}>
            {env.mockEnabled ? 'Retry reviewers' : 'Retry approval flow'}
          </Button>
        </p>
      )}
      {data?.configured && (
        <>
          <input type="hidden" name="configuredApproval" value="true" />
          <p>
            This document will follow the approval flow configured for its type.
          </p>
        </>
      )}
      {data && !data.configured && !data.reviewers.length && (
        <p>
          {env.mockEnabled ? (
            'No eligible reviewers for this document.'
          ) : user?.roles.includes('ADMIN') ? (
            <>
              To submit this document,{' '}
              <Link className="text-link" to="/admin/approval-flows">
                configure an approval flow
              </Link>{' '}
              for its type first.
            </>
          ) : (
            'Ask an administrator to configure an approval flow for this document type, then reopen this dialog.'
          )}
        </p>
      )}
      {!!data?.reviewers.length && (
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
            {data.reviewers.map((reviewer) => (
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
