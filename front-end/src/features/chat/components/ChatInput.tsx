import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { chatApi } from '@/features/chat/api/chatApi.ts'
import { SendButton } from '@/features/chat/components/SendButton.tsx'
import { MicIcon, StopIcon } from '@/shared/components/Icons.tsx'

export interface ChatInputProps {
  onSend: (message: string) => void
  onTranscribe?: (blob: Blob, signal?: AbortSignal) => Promise<string>
  disabled?: boolean
}

type MicStatus = 'idle' | 'recording' | 'transcribing'

function getMicrophoneErrorMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (
      err.name === 'NotAllowedError' ||
      err.name === 'PermissionDeniedError'
    ) {
      return 'Microphone permission was denied. Please allow microphone access and try again.'
    }
    if (err.name === 'NotFoundError') {
      return 'No microphone was found on this device.'
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message
  }
  return 'Unable to access the microphone.'
}

export function ChatInput({
  onSend,
  onTranscribe = chatApi.transcribeAudio,
  disabled = false,
}: ChatInputProps) {
  const [value, setValue] = useState('')
  const [micStatus, setMicStatus] = useState<MicStatus>('idle')
  const [micError, setMicError] = useState('')

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const sttAbortRef = useRef<AbortController | null>(null)
  const unmountedRef = useRef(false)
  const abortedRecordingRef = useRef(false)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserTimerRef = useRef<number | null>(null)
  const audioAnalyzedRef = useRef(false)
  const peakRmsRef = useRef(0)

  const stopAudioAnalysis = useCallback(() => {
    if (analyserTimerRef.current !== null) {
      window.clearInterval(analyserTimerRef.current)
      analyserTimerRef.current = null
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined)
      audioCtxRef.current = null
    }
  }, [])

  const stopStreamTracks = useCallback(() => {
    stopAudioAnalysis()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [stopAudioAnalysis])

  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      abortedRecordingRef.current = true
      sttAbortRef.current?.abort()
      sttAbortRef.current = null
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop()
      }
      recorderRef.current = null
      stopStreamTracks()
    }
  }, [stopStreamTracks])

  const handleSend = () => {
    const trimmed = value.trim()
    if (!trimmed || disabled || micStatus !== 'idle') return
    onSend(trimmed)
    setValue('')
    setMicError('')
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const transcribeBlob = async (audioBlob: Blob) => {
    const controller = new AbortController()
    sttAbortRef.current = controller
    setMicStatus('transcribing')
    setMicError('')

    try {
      const text = await onTranscribe(audioBlob, controller.signal)
      if (controller.signal.aborted || unmountedRef.current) return
      const trimmed = text.trim()
      if (trimmed) {
        setValue((prev) =>
          prev.trim() ? `${prev.trim()} ${trimmed}` : trimmed,
        )
      }
    } catch (err) {
      if (controller.signal.aborted || unmountedRef.current) return
      setMicError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Unable to transcribe audio.',
      )
    } finally {
      if (sttAbortRef.current === controller) {
        sttAbortRef.current = null
      }
      if (!controller.signal.aborted && !unmountedRef.current) {
        setMicStatus('idle')
      }
    }
  }

  const handleMicToggle = async () => {
    if (disabled || micStatus === 'transcribing') return

    if (micStatus === 'recording') {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop()
      } else {
        stopStreamTracks()
        setMicStatus('idle')
      }
      return
    }

    setMicError('')
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicError('Microphone recording is not supported in this browser.')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (unmountedRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      const recorder = new MediaRecorder(stream)
      abortedRecordingRef.current = false
      chunksRef.current = []
      audioAnalyzedRef.current = false
      peakRmsRef.current = 0
      streamRef.current = stream
      recorderRef.current = recorder

      if (typeof AudioContext !== 'undefined') {
        try {
          const ctx = new AudioContext()
          const source = ctx.createMediaStreamSource(stream)
          const analyser = ctx.createAnalyser()
          analyser.fftSize = 512
          source.connect(analyser)
          const samples = new Uint8Array(analyser.fftSize)
          audioCtxRef.current = ctx
          audioAnalyzedRef.current = true
          analyserTimerRef.current = window.setInterval(() => {
            analyser.getByteTimeDomainData(samples)
            let sumSq = 0
            for (let i = 0; i < samples.length; i += 1) {
              const norm = (samples[i] - 128) / 128
              sumSq += norm * norm
            }
            const rms = Math.sqrt(sumSq / samples.length)
            if (rms > peakRmsRef.current) peakRmsRef.current = rms
          }, 100)
        } catch {
          stopAudioAnalysis()
          audioAnalyzedRef.current = false
        }
      }

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }

      recorder.onstop = () => {
        const analyzed = audioAnalyzedRef.current
        const peakRms = peakRmsRef.current
        stopStreamTracks()
        recorderRef.current = null
        if (unmountedRef.current || abortedRecordingRef.current) {
          abortedRecordingRef.current = false
          chunksRef.current = []
          return
        }
        const mimeType = recorder.mimeType || 'audio/webm'
        const audioBlob = new Blob(chunksRef.current, { type: mimeType })
        chunksRef.current = []
        if (audioBlob.size === 0) {
          setMicError('No audio was recorded. Please try again.')
          setMicStatus('idle')
          return
        }
        if (analyzed && peakRms < 0.008) {
          setMicError(
            'No speech detected. Please speak closer to the microphone and try again.',
          )
          setMicStatus('idle')
          return
        }
        void transcribeBlob(audioBlob)
      }

      recorder.start()
      setMicStatus('recording')
    } catch (err) {
      stopStreamTracks()
      if (!unmountedRef.current) {
        setMicError(getMicrophoneErrorMessage(err))
        setMicStatus('idle')
      }
    }
  }

  const placeholder = disabled
    ? 'Thinking…'
    : micStatus === 'recording'
      ? 'Recording…'
      : micStatus === 'transcribing'
        ? 'Transcribing…'
        : 'Ask anything about your documents'

  return (
    <div className="w-full">
      <div
        className={`w-full bg-chat-input rounded-full h-[48px] px-3 flex items-center justify-between border border-transparent transition-colors ${
          disabled
            ? 'opacity-70 cursor-not-allowed'
            : 'focus-within:border-control-border'
        }`}
      >
        <div className="flex items-center flex-1 gap-2 h-full px-1.5 min-w-0">
          <input
            aria-label="Enter your question"
            className="w-full !min-h-0 !bg-transparent !border-0 !text-[14px] text-emphasis placeholder:!text-chat-hint focus:outline-none focus:ring-0 !p-0 font-normal leading-normal text-left disabled:cursor-not-allowed"
            placeholder={placeholder}
            type="text"
            value={value}
            disabled={disabled || micStatus === 'transcribing'}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleMicToggle()}
            disabled={disabled || micStatus === 'transcribing'}
            aria-label={
              micStatus === 'recording' ? 'Stop recording' : 'Start voice input'
            }
            title={
              micStatus === 'recording' ? 'Stop recording' : 'Start voice input'
            }
            aria-pressed={micStatus === 'recording'}
            className={`w-[32px] h-[32px] rounded-full flex items-center justify-center transition-colors disabled:opacity-50 ${
              micStatus === 'recording'
                ? 'bg-red-600 hover:bg-red-500 text-white animate-pulse'
                : 'bg-chat-control hover:bg-chat-hover text-icon hover:text-emphasis'
            }`}
          >
            {micStatus === 'recording' ? (
              <StopIcon className="w-3.5 h-3.5" />
            ) : (
              <MicIcon className="w-4 h-4" />
            )}
          </button>
          <SendButton
            onClick={handleSend}
            disabled={disabled || micStatus !== 'idle' || !value.trim()}
          />
        </div>
      </div>

      {micStatus === 'recording' && (
        <p role="status" className="mt-1.5 px-2 text-xs text-red-300">
          Recording audio… Click Stop recording when finished.
        </p>
      )}
      {micStatus === 'transcribing' && (
        <p role="status" className="mt-1.5 px-2 text-xs text-muted">
          Transcribing audio…
        </p>
      )}
      {micError && (
        <p role="alert" className="mt-1.5 px-2 text-xs text-red-300">
          {micError}
        </p>
      )}
    </div>
  )
}
