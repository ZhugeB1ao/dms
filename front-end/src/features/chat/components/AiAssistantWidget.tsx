import { useFetch } from '@/shared/hooks/useFetch.ts'
import Button from '@/shared/components/Button.tsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { chatApi } from '@/features/chat/api/chatApi.ts'
import { ChatArea } from '@/features/chat/components/ChatArea.tsx'
import { ChatInput } from '@/features/chat/components/ChatInput.tsx'
import type { Message, SourceCitation } from '@/features/chat/types.ts'
import {
  AssistantIcon,
  CloseIcon,
  CollapseIcon,
  ExpandIcon,
} from '@/shared/components/Icons.tsx'

function createSessionId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const MAX_TTS_CHARS = 4000

function clampTtsText(text: string): string {
  if (text.length <= MAX_TTS_CHARS) return text
  const cut = text.slice(0, MAX_TTS_CHARS)
  const lastBreak = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('\n'),
    cut.lastIndexOf(' '),
  )
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut).trim()
}

export function AiAssistantWidget() {
  const navigate = useNavigate()
  const [isOpen, setIsOpen] = useState(false)
  const health = useFetch(
    useCallback(
      (signal: AbortSignal) =>
        isOpen ? chatApi.health(signal) : Promise.resolve(false),
      [isOpen],
    ),
  )
  const [isExpanded, setIsExpanded] = useState(false)
  const [sessionId, setSessionId] = useState<string>(() => createSessionId())
  const [messages, setMessages] = useState<Message[]>([])
  const [isLoading, setIsLoading] = useState(false)

  const [ttsMessageId, setTtsMessageId] = useState<string | null>(null)
  const [ttsStatus, setTtsStatus] = useState<'idle' | 'loading' | 'playing'>(
    'idle',
  )
  const [ttsError, setTtsError] = useState<{
    messageId: string
    text: string
  } | null>(null)

  const openButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFabFocusRef = useRef(false)
  const streamAbortRef = useRef<AbortController | null>(null)
  const ttsAbortRef = useRef<AbortController | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)

  const stopTts = useCallback(() => {
    ttsAbortRef.current?.abort()
    ttsAbortRef.current = null
    if (audioRef.current) {
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current.pause()
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
    setTtsMessageId(null)
    setTtsStatus('idle')
  }, [])

  const abortInFlight = useCallback(() => {
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    setIsLoading(false)
    stopTts()
  }, [stopTts])

  useEffect(() => {
    return () => {
      abortInFlight()
    }
  }, [abortInFlight])

  useEffect(() => {
    if (!isOpen && restoreFabFocusRef.current) {
      restoreFabFocusRef.current = false
      openButtonRef.current?.focus()
    }
  }, [isOpen])

  const handleClose = useCallback(() => {
    abortInFlight()
    restoreFabFocusRef.current = true
    setIsOpen(false)
  }, [abortInFlight])

  useEffect(() => {
    if (!isOpen) return
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        handleClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, handleClose])

  function handleNewSession() {
    abortInFlight()
    setTtsError(null)
    setMessages([])
    setSessionId(createSessionId())
  }

  function handleOpenDocument(documentId: number) {
    abortInFlight()
    restoreFabFocusRef.current = false
    setIsOpen(false)
    navigate(`/documents/${documentId}`)
  }

  async function handleSend(content: string) {
    streamAbortRef.current?.abort()
    const controller = new AbortController()
    streamAbortRef.current = controller

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const userMsg: Message = {
      id: `user-${suffix}`,
      role: 'user',
      content,
    }
    const botMsgId = `assistant-${suffix}`
    const botPlaceholder: Message = {
      id: botMsgId,
      role: 'assistant',
      content: '',
      sources: [],
    }

    setMessages((prev) => [...prev, userMsg, botPlaceholder])
    setIsLoading(true)

    let accumulatedContent = ''
    let latestSources: SourceCitation[] = []

    try {
      await chatApi.askQuestionStream(
        content,
        sessionId,
        {
          onSources: (incomingSources) => {
            if (controller.signal.aborted) return
            latestSources = incomingSources
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === botMsgId
                  ? { ...msg, sources: incomingSources }
                  : msg,
              ),
            )
          },
          onDelta: (deltaText) => {
            if (controller.signal.aborted) return
            accumulatedContent += deltaText
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === botMsgId
                  ? {
                      ...msg,
                      content: accumulatedContent,
                      sources: latestSources,
                    }
                  : msg,
              ),
            )
          },
        },
        controller.signal,
      )
    } catch (err) {
      if (controller.signal.aborted) return
      const errMsg = err instanceof Error ? err.message : 'Something went wrong'
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === botMsgId
            ? { ...msg, content: `An error occurred: ${errMsg}` }
            : msg,
        ),
      )
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null
      }
      if (controller.signal.aborted) {
        setMessages((prev) =>
          prev.filter(
            (msg) => msg.id !== botMsgId || msg.content.trim().length > 0,
          ),
        )
      } else {
        setIsLoading(false)
      }
    }
  }

  async function handleToggleTts(message: Message) {
    if (ttsMessageId === message.id && ttsStatus !== 'idle') {
      stopTts()
      return
    }

    stopTts()
    const text = clampTtsText(message.content.trim())
    if (!text) return

    const controller = new AbortController()
    ttsAbortRef.current = controller
    setTtsMessageId(message.id)
    setTtsStatus('loading')
    setTtsError(null)

    try {
      const blob = await chatApi.synthesizeSpeech(text, controller.signal)
      if (controller.signal.aborted) return
      if (!blob) {
        stopTts()
        setTtsError({
          messageId: message.id,
          text: 'No speakable text available for this response.',
        })
        return
      }

      const url = URL.createObjectURL(blob)
      audioUrlRef.current = url
      const audio = new Audio(url)
      audioRef.current = audio

      audio.onended = () => {
        if (audioRef.current === audio) {
          stopTts()
        }
      }
      audio.onerror = () => {
        if (audioRef.current === audio) {
          stopTts()
          setTtsError({
            messageId: message.id,
            text: 'Unable to play synthesized audio.',
          })
        }
      }

      await audio.play()
      if (controller.signal.aborted || audioRef.current !== audio) return
      setTtsStatus('playing')
    } catch (err) {
      if (controller.signal.aborted) return
      stopTts()
      setTtsError({
        messageId: message.id,
        text: err instanceof Error ? err.message : 'Unable to generate audio.',
      })
    }
  }

  return (
    <>
      {!isOpen && (
        <button
          ref={openButtonRef}
          type="button"
          aria-label="Open AI Assistant"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full border border-white/15 bg-chat-action hover:bg-chat-action-hover px-4 py-3 text-sm font-semibold text-white shadow-xl transition-colors"
        >
          <AssistantIcon className="w-5 h-5" />
          <span>AI Assistant</span>
        </button>
      )}

      {isOpen && (
        <section
          role="dialog"
          aria-label="AI Assistant"
          className={`fixed bottom-5 right-5 z-50 flex flex-col overflow-hidden rounded-2xl border border-emphasis/15 bg-sidebar text-foreground shadow-2xl transition-all ${
            isExpanded
              ? 'w-[min(760px,calc(100vw-2rem))] h-[min(82dvh,780px)]'
              : 'w-[min(420px,calc(100vw-2rem))] h-[min(600px,calc(100dvh-2.5rem))]'
          }`}
        >
          <header className="flex items-center justify-between gap-2 border-b border-emphasis/10 bg-field px-3.5 py-2.5 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <AssistantIcon className="w-4 h-4 text-chat-link shrink-0" />
              <h2 className="text-sm font-semibold text-emphasis truncate">
                AI Assistant
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleNewSession}
                className="rounded-lg bg-chat-input hover:bg-chat-control px-2.5 py-1.5 text-xs font-medium text-secondary transition-colors"
              >
                New session
              </button>
              <button
                type="button"
                aria-label={isExpanded ? 'Collapse' : 'Expand'}
                title={isExpanded ? 'Collapse' : 'Expand'}
                aria-expanded={isExpanded}
                onClick={() => setIsExpanded((prev) => !prev)}
                className="rounded-lg p-1.5 text-subtle hover:bg-emphasis/10 hover:text-emphasis transition-colors"
              >
                {isExpanded ? (
                  <CollapseIcon className="w-4 h-4" />
                ) : (
                  <ExpandIcon className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                aria-label="Close"
                title="Close"
                onClick={handleClose}
                className="rounded-lg p-1.5 text-subtle hover:bg-emphasis/10 hover:text-emphasis transition-colors"
              >
                <CloseIcon />
              </button>
            </div>
          </header>

          {health.loading && (
            <p role="status" className="px-4 py-2 text-sm">
              Checking connection…
            </p>
          )}
          {health.error !== undefined && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 bg-amber-950/40 px-4 py-3 text-sm text-amber-100"
            >
              <p>AI Assistant is unavailable.</p>
              <Button variant="secondary" onClick={health.retry}>
                Retry connection
              </Button>
            </div>
          )}
          {messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-5 text-center">
              <div className="w-10 h-10 rounded-full bg-chat-bubble/50 border border-chat-link/30 flex items-center justify-center text-chat-link mb-3">
                <AssistantIcon className="w-5 h-5" />
              </div>
              <p className="text-base font-medium text-emphasis">
                How can I help with your documents?
              </p>
              <p className="mt-1.5 text-xs text-chat-caption max-w-[300px]">
                Ask questions across records you are authorized to access, or
                use voice input. This session stays in memory only.
              </p>
            </div>
          ) : (
            <ChatArea
              messages={messages}
              isLoading={isLoading}
              onOpenDocument={handleOpenDocument}
              ttsMessageId={ttsMessageId}
              ttsStatus={ttsStatus}
              ttsError={ttsError}
              onToggleTts={(msg) => void handleToggleTts(msg)}
            />
          )}

          <footer className="shrink-0 border-t border-emphasis/10 bg-field p-3">
            <ChatInput
              key={sessionId}
              onSend={(text) => void handleSend(text)}
              disabled={isLoading || !health.data}
            />
          </footer>
        </section>
      )}
    </>
  )
}
