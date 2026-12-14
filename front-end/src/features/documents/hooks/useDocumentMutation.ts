import { useEffect, useRef, useState } from 'react'
import { documentError } from '../api/documentErrors.ts'

// Keep just one save, status change or draft creation in flight per page.
export function useDocumentMutation() {
  const current = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(
    () => () => {
      current.current?.abort()
    },
    [],
  )
  async function run<T>(
    request: (signal: AbortSignal) => Promise<T>,
    onSuccess: (result: T) => void,
    onError?: (error: ReturnType<typeof documentError>) => string,
  ) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await request(controller.signal)
      if (!controller.signal.aborted) onSuccess(result)
    } catch (reason) {
      if (!controller.signal.aborted) {
        const error = documentError(reason)
        setError(onError ? onError(error) : error.message)
      }
    } finally {
      if (!controller.signal.aborted) {
        current.current = null
        setBusy(false)
      }
    }
  }
  return { run, busy, error, setError }
}
