import axios from 'axios'
import { env } from '@/config/env.ts'
import { api, refreshSession, session } from '@/shared/api/http.ts'
import type { SourceCitation } from '@/features/chat/types.ts'

interface RawApiSource {
  document_id?: number | null
  attachment_id?: number
  file_name?: string
  source?: string
  text?: string
  score?: number
}

interface StreamPayload {
  event?: string
  sources?: RawApiSource[]
  in_scope?: boolean
  text?: string
  detail?: string
}

export interface StreamCallbacks {
  onSources?: (sources: SourceCitation[], inScope: boolean) => void
  onDelta?: (text: string) => void
}

async function fetchWithAuthRetry(
  endpoint: string,
  buildInit: (bearer: string | null) => RequestInit,
): Promise<Response> {
  let res = await fetch(endpoint, buildInit(session.token))
  if (res.status === 401) {
    const freshToken = await refreshSession().catch(() => null)
    if (freshToken) {
      res = await fetch(endpoint, buildInit(freshToken))
    }
  }
  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as {
      detail?: string
      message?: string
    }
    throw new Error(
      errorData.detail || errorData.message || `Server error (${res.status})`,
    )
  }
  return res
}

function mapSource(raw: RawApiSource, index: number): SourceCitation {
  const title =
    raw.file_name ||
    raw.source ||
    (raw.document_id != null ? `Document #${raw.document_id}` : 'Document')
  const extension = title.includes('.') ? title.split('.').pop()?.trim() : ''

  return {
    id: `src-${raw.document_id ?? 'doc'}-${raw.attachment_id ?? index}-${index}`,
    type: 'document',
    title,
    // The API sends null for file-service sources, which have no DMS document to open.
    documentId: raw.document_id ?? undefined,
    attachmentId: raw.attachment_id,
    description:
      raw.score !== undefined
        ? `Similarity: ${Math.min(100, Math.max(0, raw.score * 100)).toFixed(1)}%`
        : undefined,
    text: raw.text,
    score: raw.score,
    fileType: extension ? extension.toUpperCase() : 'DOC',
  }
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'mp4'
  if (mimeType.includes('ogg')) return 'ogg'
  if (mimeType.includes('wav')) return 'wav'
  return 'webm'
}

export const chatApi = {
  async health(signal: AbortSignal) {
    const { data } = await api.get<{ status: string }>('/ai/health', {
      signal,
      timeout: 5000,
    })
    if (data?.status !== 'ok') throw new Error('AI service unavailable')
    return true
  },
  async askQuestionStream(
    question: string,
    sessionId: string | undefined,
    callbacks: StreamCallbacks,
    signal?: AbortSignal,
    topK?: number,
  ): Promise<void> {
    const { onSources, onDelta } = callbacks
    const endpoint = `${env.apiBaseUrl}/ai/ask/stream`

    try {
      const res = await fetchWithAuthRetry(endpoint, (bearer) => ({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({
          question,
          ...(sessionId ? { session_id: sessionId } : {}),
          ...(topK !== undefined ? { top_k: topK } : {}),
        }),
        signal,
      }))

      if (!res.body) {
        throw new Error('This browser does not support ReadableStream.')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''

      const processBlock = (block: string): boolean => {
        for (const line of block.split(/\r?\n/)) {
          const trimmedLine = line.trim()
          if (!trimmedLine.startsWith('data:')) continue
          const raw = trimmedLine.slice(5).trim()
          if (raw === '[DONE]') return true

          let payload: StreamPayload | null = null
          try {
            payload = JSON.parse(raw) as StreamPayload
          } catch {
            // Ignore malformed SSE chunk
          }
          if (!payload) continue

          if (payload.event === 'error') {
            throw new Error(
              payload.detail || 'The AI service returned an error.',
            )
          }
          if (payload.event === 'sources' && onSources) {
            const mappedSources = (payload.sources || []).map(mapSource)
            onSources(mappedSources, payload.in_scope ?? true)
          } else if (payload.event === 'delta' && onDelta && payload.text) {
            onDelta(payload.text)
          }
        }
        return false
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          buffer += decoder.decode()
          if (buffer.trim()) {
            processBlock(buffer)
          }
          break
        }

        buffer += decoder.decode(value, { stream: true })
        const blocks = buffer.split(/\r?\n\r?\n/)
        buffer = blocks.pop() ?? ''

        for (const block of blocks) {
          if (processBlock(block)) return
        }
      }
    } catch (err) {
      if (signal?.aborted) return
      throw err
    }
  },

  async transcribeAudio(blob: Blob, signal?: AbortSignal): Promise<string> {
    const ext = extensionForMime(blob.type || '')
    const formData = new FormData()
    formData.append('file', blob, `recording.${ext}`)

    try {
      const { data } = await api.post<{ text?: unknown }>('/ai/stt', formData, {
        signal,
        timeout: 60000,
      })
      return typeof data?.text === 'string' ? data.text : ''
    } catch (err) {
      if (signal?.aborted || axios.isCancel(err)) throw err
      if (axios.isAxiosError(err)) {
        const payload = err.response?.data as
          { detail?: string; message?: string } | undefined
        const msg = payload?.detail || payload?.message
        if (typeof msg === 'string' && msg.trim()) {
          throw new Error(msg, { cause: err })
        }
        if (err.response?.status) {
          throw new Error(`Server error (${err.response.status})`, {
            cause: err,
          })
        }
      }
      throw err
    }
  },

  async synthesizeSpeech(
    text: string,
    signal?: AbortSignal,
  ): Promise<Blob | null> {
    const endpoint = `${env.apiBaseUrl}/ai/tts`
    const res = await fetchWithAuthRetry(endpoint, (bearer) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ text }),
      signal,
    }))

    if (res.status === 204) return null
    const blob = await res.blob()
    return blob.size > 0 ? blob : null
  },
}
