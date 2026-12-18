import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/features/auth/context/useAuth.ts'
import Button from '@/shared/components/Button.tsx'
import { documentsApi } from '@/features/documents/api/documentsApi.ts'
import { incomingDocumentsApi } from '@/features/documents/api/incomingDocumentsApi.ts'
import { canRunIncomingAction } from '@/features/documents/permissions.ts'
import type {
  DocumentDetail,
  IncomingCommand,
} from '@/features/documents/types.ts'
import AssignIncomingDialog from '@/features/documents/components/incoming/AssignIncomingDialog.tsx'
import CompleteIncomingTaskDialog from '@/features/documents/components/incoming/CompleteIncomingTaskDialog.tsx'
import { documentError } from '@/features/documents/api/documentErrors.ts'

const notices = {
  assign: 'Document assigned for processing.',
  accept: 'Task accepted.',
  complete: 'Processing result saved.',
}

export default function IncomingTaskActions({
  document,
  onChanged,
  onUnavailable,
  focusHeading,
}: {
  document: DocumentDetail
  onChanged: (
    doc: DocumentDetail,
    notice: string,
    action: IncomingCommand['action'],
  ) => void
  onUnavailable: (message: string) => void
  focusHeading: () => void
}) {
  const { user } = useAuth()
  const [modal, setModal] = useState<'assign' | 'complete' | null>(null)
  const [accepting, setAccepting] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function transition(input: IncomingCommand, signal: AbortSignal) {
    const response = await incomingDocumentsApi.transition(
      document.id,
      input,
      signal,
    )
    const isReassign = document.status !== 'NEW'
    const notice =
      input.action === 'assign' && isReassign
        ? 'Document reassigned for processing.'
        : notices[input.action]
    let fresh: DocumentDetail
    try {
      fresh = response ?? (await documentsApi.get(document.id, signal))
    } catch {
      if (!signal.aborted)
        onUnavailable(`${notice} Unable to reload this document.`)
      return
    }
    if (signal.aborted) return
    setModal(null)
    onChanged(fresh, notice, input.action)
    requestAnimationFrame(focusHeading)
  }

  async function accept() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setAccepting(true)
    setError('')
    try {
      await transition(
        { action: 'accept', version: document.version },
        controller.signal,
      )
    } catch (cause) {
      if (!controller.signal.aborted) {
        const failure = documentError(cause)
        if ([403, 404, 409].includes(failure.status ?? 0))
          onUnavailable(failure.message)
        else setError(failure.message)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setAccepting(false)
    }
  }

  if (!document.incoming) return null
  const canAssign = canRunIncomingAction(user, document, 'assign')
  const isReassign = document.status !== 'NEW'
  const canAccept = canRunIncomingAction(user, document, 'accept')
  const canComplete = canRunIncomingAction(user, document, 'complete')
  return (
    <>
      {canAssign && (
        <Button onClick={() => setModal('assign')}>
          {isReassign ? 'Reassign' : 'Assign for processing'}
        </Button>
      )}
      {canAccept && (
        <Button disabled={accepting} onClick={() => void accept()}>
          {accepting ? 'Accepting…' : 'Accept task'}
        </Button>
      )}
      {canComplete && (
        <Button onClick={() => setModal('complete')}>Complete task</Button>
      )}
      {error && <p role="alert">{error}</p>}
      {canAssign && modal === 'assign' && (
        <AssignIncomingDialog
          document={{ ...document, incoming: document.incoming }}
          reassign={isReassign}
          onClose={() => setModal(null)}
          onConflict={onUnavailable}
          onAssign={transition}
        />
      )}
      {canComplete && modal === 'complete' && (
        <CompleteIncomingTaskDialog
          document={document}
          onClose={() => setModal(null)}
          onConflict={onUnavailable}
          onComplete={(result, signal) =>
            transition(
              { action: 'complete', version: document.version, result },
              signal,
            )
          }
        />
      )}
    </>
  )
}
