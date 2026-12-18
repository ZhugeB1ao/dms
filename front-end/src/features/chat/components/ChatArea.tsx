import { useEffect, useRef } from 'react'
import type { Message } from '@/features/chat/types.ts'
import { UserMessage } from '@/features/chat/components/UserMessage.tsx'
import { AssistantMessage } from '@/features/chat/components/AssistantMessage.tsx'

export interface ChatAreaProps {
  messages: Message[]
  isLoading?: boolean
  onOpenDocument: (documentId: number) => void
  ttsMessageId?: string | null
  ttsStatus?: 'idle' | 'loading' | 'playing'
  ttsError?: { messageId: string; text: string } | null
  onToggleTts?: (message: Message) => void
}

export function ChatArea({
  messages,
  isLoading = false,
  onOpenDocument,
  ttsMessageId = null,
  ttsStatus = 'idle',
  ttsError = null,
  onToggleTts,
}: ChatAreaProps) {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, isLoading])

  const lastMessage = messages[messages.length - 1]
  const isWaitingFirstToken =
    isLoading &&
    (!lastMessage || lastMessage.role === 'user' || !lastMessage.content)

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3">
      <div className="w-full flex flex-col space-y-4">
        {messages.map((msg) =>
          msg.role === 'user' ? (
            <UserMessage key={msg.id} message={msg} />
          ) : (
            <AssistantMessage
              key={msg.id}
              message={msg}
              onOpenDocument={onOpenDocument}
              ttsStatus={ttsMessageId === msg.id ? ttsStatus : 'idle'}
              ttsError={
                ttsError?.messageId === msg.id ? ttsError.text : undefined
              }
              onToggleTts={onToggleTts}
              isStreaming={isLoading && msg.id === lastMessage?.id}
            />
          ),
        )}

        {isWaitingFirstToken && (
          <article
            aria-label="Thinking"
            className="flex flex-col items-start w-full space-y-2"
          >
            <div className="flex items-center gap-1.5 py-2 px-1">
              <span className="w-2 h-2 rounded-full bg-emphasis animate-pulse" />
              <span className="w-2 h-2 rounded-full bg-emphasis animate-pulse [animation-delay:200ms]" />
              <span className="w-2 h-2 rounded-full bg-emphasis animate-pulse [animation-delay:400ms]" />
              <span className="text-xs text-hint ml-2 font-mono">
                Searching documents…
              </span>
            </div>
          </article>
        )}
      </div>
    </div>
  )
}
