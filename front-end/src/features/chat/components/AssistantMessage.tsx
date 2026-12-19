import type { Message, SourceCitation } from '@/features/chat/types.ts'
import {
  DocumentIcon,
  SpeakerIcon,
  StopIcon,
} from '@/shared/components/Icons.tsx'

export interface AssistantMessageProps {
  message: Message
  onOpenDocument: (documentId: number) => void
  ttsStatus?: 'idle' | 'loading' | 'playing'
  ttsError?: string
  onToggleTts?: (message: Message) => void
  isStreaming?: boolean
}

function formatAnswer(content: string): string {
  if (!content) return ''

  return content
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/([.:;!?])\s+([–—-]\s+)/g, '$1\n$2')
    .replace(/(?:^|\r\n|\r|\n|\s)\*+\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimStart()
}

function deduplicateCitations(sources?: SourceCitation[]): SourceCitation[] {
  if (!sources || sources.length === 0) return []
  const byKey = new Map<string, SourceCitation>()
  for (const source of sources) {
    const key =
      source.documentId !== undefined
        ? `doc:${source.documentId}`
        : source.title
    const existing = byKey.get(key)
    if (!existing || (source.score ?? 0) > (existing.score ?? 0)) {
      byKey.set(key, source)
    }
  }
  return [...byKey.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
}

const scorePercent = (score: number) =>
  Math.min(100, Math.max(0, Math.round(score * 100)))

export function AssistantMessage({
  message,
  onOpenDocument,
  ttsStatus = 'idle',
  ttsError,
  onToggleTts,
  isStreaming = false,
}: AssistantMessageProps) {
  const citations = deduplicateCitations(message.sources)
  const formattedContent = formatAnswer(message.content)

  return (
    <article
      aria-label="AI assistant response"
      className="flex flex-col items-start w-full space-y-2 select-text"
    >
      {formattedContent && (
        <div className="text-secondary text-[14px] leading-relaxed whitespace-pre-wrap break-words">
          {formattedContent}
        </div>
      )}

      {citations.length > 0 && (
        <div
          className="flex flex-wrap gap-1.5 pt-0.5"
          aria-label="Cited documents"
        >
          {citations.map((source) => (
            <button
              key={source.id}
              type="button"
              disabled={source.documentId === undefined}
              onClick={() => {
                if (source.documentId !== undefined) {
                  onOpenDocument(source.documentId)
                }
              }}
              title={
                source.documentId !== undefined
                  ? `Open document: ${source.title}${source.score !== undefined ? ` (${scorePercent(source.score)}%)` : ''}`
                  : source.title
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-panel hover:bg-control-hover border border-emphasis/10 hover:border-chat-link/50 text-xs text-secondary select-none transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default"
            >
              <DocumentIcon className="w-3.5 h-3.5 text-chat-link shrink-0" />
              <span className="truncate max-w-[200px]">{source.title}</span>
              {source.score !== undefined && (
                <span className="text-[10.5px] text-hint font-mono">
                  {scorePercent(source.score)}%
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {onToggleTts && formattedContent.trim().length > 0 && !isStreaming && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => onToggleTts(message)}
            aria-label={
              ttsStatus === 'playing'
                ? 'Stop'
                : ttsStatus === 'loading'
                  ? 'Loading audio'
                  : 'Listen'
            }
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted hover:bg-emphasis/5 hover:text-emphasis transition-colors"
          >
            {ttsStatus === 'playing' ? (
              <>
                <StopIcon className="w-3.5 h-3.5 text-chat-link" />
                <span>Stop</span>
              </>
            ) : ttsStatus === 'loading' ? (
              <>
                <SpeakerIcon className="w-3.5 h-3.5 animate-pulse text-chat-link" />
                <span>Loading…</span>
              </>
            ) : (
              <>
                <SpeakerIcon className="w-3.5 h-3.5" />
                <span>Listen</span>
              </>
            )}
          </button>
          {ttsError && (
            <span role="alert" className="text-xs text-red-300">
              {ttsError}
            </span>
          )}
        </div>
      )}
    </article>
  )
}
