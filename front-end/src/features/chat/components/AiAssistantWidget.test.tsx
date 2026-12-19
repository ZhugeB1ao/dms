import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import { handlers, resetMock } from '@/mocks/handlers.ts'
import { authHttp, session } from '@/shared/api/http.ts'
import { chatApi } from '@/features/chat/api/chatApi.ts'
import { AiAssistantWidget } from '@/features/chat/components/AiAssistantWidget.tsx'

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const server = setupServer(...handlers)

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())

function LocationProbe() {
  const location = useLocation()
  return <output aria-label="Current URL">{location.pathname}</output>
}

function renderWidget(initialPath = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocationProbe />
      <AiAssistantWidget />
    </MemoryRouter>,
  )
}

interface MockAudioInstance {
  src: string
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  onended: (() => void) | null
  onerror: (() => void) | null
}

describe('AiAssistantWidget', () => {
  let audioInstances: MockAudioInstance[] = []
  let originalAudio: typeof globalThis.Audio | undefined
  let originalMediaRecorder: typeof globalThis.MediaRecorder | undefined
  let originalMediaDevices: MediaDevices | undefined
  let originalCreateObjectURL: typeof URL.createObjectURL | undefined
  let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined
  let trackStopSpy: ReturnType<typeof vi.fn>
  let getUserMediaMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    session.set('valid-jwt')
    localStorage.clear()
    sessionStorage.clear()
    audioInstances = []

    originalAudio = globalThis.Audio
    originalMediaRecorder = globalThis.MediaRecorder
    originalMediaDevices = navigator.mediaDevices
    originalCreateObjectURL = URL.createObjectURL
    originalRevokeObjectURL = URL.revokeObjectURL

    trackStopSpy = vi.fn()
    getUserMediaMock = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: trackStopSpy }],
    })

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      writable: true,
      value: {
        getUserMedia: getUserMediaMock,
      },
    })

    class MockMediaRecorder {
      state: RecordingState = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: BlobEvent) => void) | null = null
      onstop: (() => void) | null = null

      start() {
        this.state = 'recording'
      }

      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({
          data: new Blob(['voice-bytes'], { type: 'audio/webm' }),
        } as BlobEvent)
        this.onstop?.()
      }
    }

    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: MockMediaRecorder,
    })

    const MockAudio = vi.fn(function (this: MockAudioInstance, src: string) {
      const instance: MockAudioInstance = {
        src,
        play: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn(),
        onended: null,
        onerror: null,
      }
      audioInstances.push(instance)
      return instance as unknown as HTMLAudioElement
    })

    Object.defineProperty(globalThis, 'Audio', {
      configurable: true,
      writable: true,
      value: MockAudio,
    })

    URL.createObjectURL = vi.fn(() => 'blob:mock-tts-audio-1')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    server.resetHandlers()
    resetMock()
    session.clear()
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()

    if (originalAudio) {
      Object.defineProperty(globalThis, 'Audio', {
        configurable: true,
        writable: true,
        value: originalAudio,
      })
    }
    if (originalMediaRecorder) {
      Object.defineProperty(globalThis, 'MediaRecorder', {
        configurable: true,
        writable: true,
        value: originalMediaRecorder,
      })
    }
    if (originalMediaDevices !== undefined) {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: originalMediaDevices,
      })
    }
    if (originalCreateObjectURL) {
      URL.createObjectURL = originalCreateObjectURL
    }
    if (originalRevokeObjectURL) {
      URL.revokeObjectURL = originalRevokeObjectURL
    }
  })

  it('checks availability only on open and lets the user retry after an outage', async () => {
    const user = userEvent.setup()
    let checks = 0
    server.use(
      http.get('/api/ai/health', () =>
        ++checks === 1
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json({ status: 'ok' }),
      ),
    )
    renderWidget()
    expect(checks).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    expect(await screen.findByText(/assistant is unavailable/i)).toBeVisible()
    expect(
      screen.getByRole('textbox', { name: 'Enter your question' }),
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Retry connection' }))
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Enter your question' }),
      ).toBeEnabled(),
    )
    expect(checks).toBe(2)
  })

  it('opens floating popup with New session, Expand/Collapse, and Close controls', async () => {
    const user = userEvent.setup()
    renderWidget()

    const fab = screen.getByRole('button', { name: 'Open AI Assistant' })
    expect(fab).toBeVisible()
    expect(screen.queryByRole('dialog', { name: 'AI Assistant' })).toBeNull()

    await user.click(fab)

    const dialog = screen.getByRole('dialog', { name: 'AI Assistant' })
    expect(dialog).toBeVisible()
    expect(
      within(dialog).getByRole('button', { name: 'New session' }),
    ).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Expand' })).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: 'Expand' }))
    expect(
      within(dialog).getByRole('button', { name: 'Collapse' }),
    ).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: 'Collapse' }))
    expect(within(dialog).getByRole('button', { name: 'Expand' })).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'AI Assistant' })).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Open AI Assistant' }),
    ).toBeVisible()
  })

  it('streams SSE response with session_id and navigates to document detail on citation click', async () => {
    const user = userEvent.setup()
    const capturedBodies: Array<{ question?: string; session_id?: string }> = []

    server.use(
      http.post('/api/ai/ask/stream', async ({ request }) => {
        capturedBodies.push(
          (await request.json()) as {
            question?: string
            session_id?: string
          },
        )
        const sse = [
          'data: {"event":"sources","in_scope":true,"sources":[{"document_id":42,"attachment_id":7,"file_name":"academic_regulation_2026.pdf","text":"Article 3","score":0.95}]}',
          'data: {"event":"delta","text":"Students must complete "}',
          'data: {"event":"delta","text":"130 credits."}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
    )

    renderWidget('/dashboard')
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    const input = screen.getByRole('textbox', { name: 'Enter your question' })
    await user.type(input, 'What are graduation rules?')
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    expect(
      await screen.findByText('Students must complete 130 credits.'),
    ).toBeVisible()
    expect(capturedBodies).toHaveLength(1)
    expect(capturedBodies[0].question).toBe('What are graduation rules?')
    expect(capturedBodies[0].session_id).toMatch(UUID_REGEX)

    const citation = screen.getByRole('button', {
      name: /academic_regulation_2026\.pdf/i,
    })
    expect(citation).toBeVisible()
    await user.click(citation)

    expect(screen.getByLabelText('Current URL')).toHaveTextContent(
      '/documents/42',
    )
  })

  it('clamps citation scores above 1 and below 0 into 0–100%', async () => {
    const user = userEvent.setup()

    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          'data: {"event":"sources","in_scope":true,"sources":[{"document_id":42,"attachment_id":7,"file_name":"high_score.pdf","text":"A","score":2.0},{"document_id":43,"attachment_id":8,"file_name":"negative_score.pdf","text":"B","score":-0.2}]}',
          'data: {"event":"delta","text":"Answer with citations."}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
    )

    renderWidget('/dashboard')
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Check scores',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    expect(await screen.findByText('Answer with citations.')).toBeVisible()

    const highBtn = screen.getByRole('button', { name: /high_score\.pdf/i })
    expect(highBtn).toHaveTextContent('100%')
    expect(highBtn).not.toHaveTextContent('200%')

    const negBtn = screen.getByRole('button', { name: /negative_score\.pdf/i })
    expect(negBtn).toHaveTextContent('0%')
    expect(negBtn).not.toHaveTextContent('-20%')
  })

  it('clears messages and rotates session_id on New session without browser storage persistence', async () => {
    const user = userEvent.setup()
    const seenSessionIds: string[] = []

    server.use(
      http.post('/api/ai/ask/stream', async ({ request }) => {
        const body = (await request.json()) as {
          question: string
          session_id: string
        }
        seenSessionIds.push(body.session_id)
        const sse = [
          `data: ${JSON.stringify({ event: 'delta', text: `Reply to: ${body.question}` })}`,
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    const input = screen.getByRole('textbox', { name: 'Enter your question' })
    await user.type(input, 'First question')
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Reply to: First question')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'New session' }))
    expect(screen.queryByText('First question')).toBeNull()
    expect(screen.queryByText('Reply to: First question')).toBeNull()

    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Second question',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Reply to: Second question')).toBeVisible()

    expect(seenSessionIds).toHaveLength(2)
    expect(seenSessionIds[0]).toMatch(UUID_REGEX)
    expect(seenSessionIds[1]).toMatch(UUID_REGEX)
    expect(seenSessionIds[1]).not.toBe(seenSessionIds[0])
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('records audio via Mic and transcribes via /api/ai/stt, or shows an error on permission failure', async () => {
    const user = userEvent.setup()
    let receivedAudioFile = false

    server.use(
      http.post('/api/ai/stt', async ({ request }) => {
        const body = await request.text()
        receivedAudioFile =
          /\bname="file";\s*filename="recording\.webm"/.test(body) &&
          body.includes('voice-bytes')
        return HttpResponse.json({ text: 'Summarize incoming decisions' })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    expect(getUserMediaMock).toHaveBeenCalledWith({ audio: true })

    await user.click(screen.getByRole('button', { name: 'Stop recording' }))

    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Enter your question' }),
      ).toHaveValue('Summarize incoming decisions'),
    )
    expect(receivedAudioFile).toBe(true)
    expect(trackStopSpy).toHaveBeenCalled()

    getUserMediaMock.mockRejectedValueOnce(
      new DOMException('Permission denied', 'NotAllowedError'),
    )
    await user.click(screen.getByRole('button', { name: 'Start voice input' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /microphone permission/i,
    )
  })

  it('plays TTS audio on Listen click and pauses + revokes URL on Stop click', async () => {
    const user = userEvent.setup()
    let ttsText = ''

    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          'data: {"event":"delta","text":"Decision 101 is active."}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
      http.post('/api/ai/tts', async ({ request }) => {
        const body = (await request.json()) as { text: string }
        ttsText = body.text
        return new HttpResponse(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'audio/mpeg' },
        })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Status of Decision 101?',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Decision 101 is active.')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Listen' }))
    const stopButton = await screen.findByRole('button', { name: 'Stop' })
    expect(stopButton).toBeVisible()
    expect(ttsText).toBe('Decision 101 is active.')
    expect(audioInstances).toHaveLength(1)
    expect(audioInstances[0].play).toHaveBeenCalledTimes(1)

    await user.click(stopButton)
    expect(audioInstances[0].pause).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-tts-audio-1')
    expect(screen.getByRole('button', { name: 'Listen' })).toBeVisible()
  })

  it('aborts in-flight stream requests and stops active audio playback when closing popup', async () => {
    const user = userEvent.setup()
    let capturedStreamSignal: AbortSignal | undefined

    const originalAskStream = chatApi.askQuestionStream.bind(chatApi)
    vi.spyOn(chatApi, 'askQuestionStream').mockImplementation(
      (question, sessionId, callbacks, signal, topK) => {
        if (question === 'Hang forever') {
          capturedStreamSignal = signal
          return new Promise<void>((resolve) => {
            if (signal?.aborted) {
              resolve()
              return
            }
            signal?.addEventListener('abort', () => resolve(), { once: true })
          })
        }
        return originalAskStream(question, sessionId, callbacks, signal, topK)
      },
    )

    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          'data: {"event":"delta","text":"Audio ready."}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
      http.post(
        '/api/ai/tts',
        () =>
          new HttpResponse(new Uint8Array([4, 5, 6]), {
            headers: { 'Content-Type': 'audio/mpeg' },
          }),
      ),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Ready response',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Audio ready.')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Listen' }))
    await screen.findByRole('button', { name: 'Stop' })

    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Hang forever',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => {
      expect(capturedStreamSignal).toBeDefined()
      expect(capturedStreamSignal?.aborted).toBe(false)
    })

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(capturedStreamSignal?.aborted).toBe(true))
    expect(audioInstances[0].pause).toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-tts-audio-1')
    expect(screen.queryByRole('dialog', { name: 'AI Assistant' })).toBeNull()
  })

  it('works end-to-end against default MSW handlers for stream, STT, and TTS', async () => {
    const user = userEvent.setup()
    const { data } = await authHttp.post<{
      accessToken: string
      refreshToken: string
    }>('/auth/login', { username: 'employee', password: 'Demo12345!' })
    session.set(data.accessToken, data.refreshToken)

    renderWidget('/dashboard')
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))

    const input = screen.getByRole('textbox', { name: 'Enter your question' })
    await waitFor(() =>
      expect(input).toHaveValue('What are the scholarship review rules?'),
    )

    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(
      await screen.findByText(
        /Based on Decision No\. 101\/QD-HSU, this record addresses/,
      ),
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Listen' }))
    await screen.findByRole('button', { name: 'Stop' })
    await user.click(screen.getByRole('button', { name: 'Stop' }))

    await user.click(
      screen.getByRole('button', { name: /document-1-attachment\.pdf/i }),
    )
    expect(screen.getByLabelText('Current URL')).toHaveTextContent(
      '/documents/1',
    )
  })

  it('shows a notice instead of playing audio when TTS returns 204 No Content', async () => {
    const user = userEvent.setup()

    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          'data: {"event":"delta","text":"[doc.pdf, document_id: 1]"}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
      http.post('/api/ai/tts', () => new HttpResponse(null, { status: 204 })),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))

    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Citation only',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('[doc.pdf, document_id: 1]')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Listen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No speakable text available for this response.',
    )
    expect(audioInstances).toHaveLength(0)
  })

  it('preserves mid-sentence hyphens and years while breaking inline lists', async () => {
    const user = userEvent.setup()
    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          `data: ${JSON.stringify({ event: 'delta', text: '**Phòng Hành chính - Nhân sự** (2025 - 2026): - Item 1' })}`,
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Check hyphens',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    const article = await screen.findByRole('article', {
      name: 'AI assistant response',
    })
    await waitFor(() =>
      expect(article.textContent).toContain(
        'Phòng Hành chính - Nhân sự (2025 - 2026):\n- Item 1',
      ),
    )
  })

  it('truncates long answers to <= 4000 chars before sending to TTS', async () => {
    const user = userEvent.setup()
    let capturedTtsText = ''
    const longAnswer = `${'word '.repeat(850)}end.`

    server.use(
      http.post('/api/ai/ask/stream', () => {
        const sse = [
          `data: ${JSON.stringify({ event: 'delta', text: longAnswer })}`,
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
      http.post('/api/ai/tts', async ({ request }) => {
        const body = (await request.json()) as { text: string }
        capturedTtsText = body.text
        return new HttpResponse(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'audio/mpeg' },
        })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Enter your question' }),
      'Long doc',
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByRole('button', { name: 'Listen' })
    await user.click(screen.getByRole('button', { name: 'Listen' }))
    await screen.findByRole('button', { name: 'Stop' })

    expect(capturedTtsText.length).toBeGreaterThan(0)
    expect(capturedTtsText.length).toBeLessThanOrEqual(4000)
    expect(capturedTtsText.endsWith('word')).toBe(true)
  })

  it('skips /api/ai/stt when recorded audio blob is empty', async () => {
    const user = userEvent.setup()
    let sttCalled = false

    class EmptyMediaRecorder {
      state: RecordingState = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: BlobEvent) => void) | null = null
      onstop: (() => void) | null = null
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.onstop?.()
      }
    }

    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: EmptyMediaRecorder,
    })
    server.use(
      http.post('/api/ai/stt', () => {
        sttCalled = true
        return HttpResponse.json({ text: 'should not happen' })
      }),
    )

    renderWidget()
    await user.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /no audio was recorded/i,
    )
    expect(sttCalled).toBe(false)
  })
})
