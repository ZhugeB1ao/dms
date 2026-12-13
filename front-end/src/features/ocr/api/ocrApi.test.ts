import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { session } from '@/shared/api/http.ts'
import { chatApi } from '@/features/chat/api/chatApi.ts'
import { ocrApi } from '@/features/ocr/api/ocrApi.ts'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  session.clear()
  sessionStorage.clear()
})
afterAll(() => server.close())

describe('ocrApi & chatApi real API integration via env.apiBaseUrl (/api)', () => {
  it('calls document-service OCR endpoints with Authorization header', async () => {
    session.set('valid-jwt', 'valid-refresh')
    const hitPaths: string[] = []
    let capturedQuery = ''

    server.use(
      http.get('/api/documents/ocr-attachments', ({ request }) => {
        const url = new URL(request.url)
        hitPaths.push(url.pathname)
        capturedQuery = url.search
        expect(request.headers.get('authorization')).toBe('Bearer valid-jwt')
        return HttpResponse.json({
          content: [
            {
              attachmentId: 42,
              documentId: 7,
              documentSummary: 'Decision 42',
              documentDirection: 'INCOMING',
              documentStatus: 'PUBLISHED',
              fileName: 'scan-42.pdf',
              mimeType: 'application/pdf',
              fileSize: 2048,
              versionNo: 1,
              ocrStatus: 'DONE',
              ocrError: null,
              hasOcrText: true,
              uploadedAt: '2026-10-15T08:00:00Z',
              ocrUpdatedAt: '2026-10-15T08:05:00Z',
            },
          ],
          totalElements: 1,
          totalPages: 1,
          page: 0,
          size: 10,
        })
      }),
      http.post('/api/documents/7/attachments/42/ocr', ({ request }) => {
        hitPaths.push(new URL(request.url).pathname)
        return HttpResponse.json(
          {
            attachmentId: 42,
            documentId: 7,
            fileName: 'scan-42.pdf',
            mimeType: 'application/pdf',
            fileSize: 2048,
            ocrStatus: 'PENDING',
            ocrText: null,
            ocrError: null,
            ocrUpdatedAt: '2026-10-15T08:06:00Z',
            ocrQueuedAt: '2026-10-15T08:06:00Z',
          },
          { status: 202 },
        )
      }),
      http.get('/api/documents/7/attachments/42/ocr', ({ request }) => {
        hitPaths.push(new URL(request.url).pathname)
        return HttpResponse.json({
          attachmentId: 42,
          documentId: 7,
          fileName: 'scan-42.pdf',
          mimeType: 'application/pdf',
          fileSize: 2048,
          ocrStatus: 'DONE',
          ocrText: 'Extracted Vietnamese text from Tesseract',
          ocrError: null,
          ocrUpdatedAt: '2026-10-15T08:06:05Z',
          ocrQueuedAt: '2026-10-15T08:06:00Z',
        })
      }),
    )

    const page = await ocrApi.list({
      status: 'DONE',
      keyword: 'Decision',
      page: 0,
      size: 10,
    })
    expect(page.totalElements).toBe(1)
    expect(page.content[0].fileName).toBe('scan-42.pdf')
    expect(new URLSearchParams(capturedQuery).get('status')).toBe('DONE')
    expect(new URLSearchParams(capturedQuery).get('keyword')).toBe('Decision')

    const queued = await ocrApi.run(7, 42)
    expect(queued.ocrStatus).toBe('PENDING')

    const result = await ocrApi.getResult(7, 42)
    expect(result.ocrText).toBe('Extracted Vietnamese text from Tesseract')

    expect(hitPaths).toEqual([
      '/api/documents/ocr-attachments',
      '/api/documents/7/attachments/42/ocr',
      '/api/documents/7/attachments/42/ocr',
    ])
  })

  it('refreshes token on 401 via Axios interceptor and surfaces server errors', async () => {
    session.set('expired-jwt', 'refresh-1')

    server.use(
      http.get('/api/documents/ocr-attachments', ({ request }) => {
        if (request.headers.get('authorization') === 'Bearer fresh-jwt') {
          return HttpResponse.json({
            content: [],
            totalElements: 0,
            totalPages: 0,
            page: 0,
            size: 10,
          })
        }
        return HttpResponse.json({ message: 'Expired' }, { status: 401 })
      }),
      http.post('/api/auth/refresh', () =>
        HttpResponse.json({
          accessToken: 'fresh-jwt',
          refreshToken: 'refresh-2',
          tokenType: 'Bearer',
        }),
      ),
    )

    const empty = await ocrApi.list({ page: 0, size: 10 })
    expect(empty.content).toEqual([])
    expect(session.token).toBe('fresh-jwt')

    server.use(
      http.get('/api/documents/ocr-attachments', () =>
        HttpResponse.json({ message: 'Database unavailable' }, { status: 500 }),
      ),
    )

    await expect(ocrApi.list({ page: 0, size: 10 })).rejects.toMatchObject({
      response: {
        status: 500,
        data: { message: 'Database unavailable' },
      },
    })
    expect(sessionStorage.getItem('mock_documents')).toBeNull()
  })

  it('streams SSE from /api/ai/ask/stream and throws real errors instead of offline mock text', async () => {
    session.set('valid-jwt', 'valid-refresh')
    const deltas: string[] = []
    let receivedSourcesCount = 0

    server.use(
      http.post('/api/ai/ask/stream', async ({ request }) => {
        expect(request.headers.get('authorization')).toBe('Bearer valid-jwt')
        const body = (await request.json()) as {
          question: string
          session_id?: string
        }
        expect(body.question).toBe('Điều kiện tốt nghiệp?')
        expect(body.session_id).toBe('test-session-1')
        const sse = [
          'data: {"event":"sources","in_scope":true,"sources":[{"document_id":7,"attachment_id":42,"file_name":"quy_che.pdf","text":"Điều 3","score":0.92}]}',
          'data: {"event":"delta","text":"Tích lũy đủ "}',
          'data: {"event":"delta","text":"tín chỉ."}',
          'data: [DONE]',
          '',
        ].join('\n\n')
        return new HttpResponse(sse, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }),
    )

    await chatApi.askQuestionStream('Điều kiện tốt nghiệp?', 'test-session-1', {
      onSources: (sources) => {
        receivedSourcesCount = sources.length
      },
      onDelta: (chunk) => deltas.push(chunk),
    })

    expect(receivedSourcesCount).toBe(1)
    expect(deltas.join('')).toBe('Tích lũy đủ tín chỉ.')

    server.use(
      http.post('/api/ai/ask/stream', () =>
        HttpResponse.json(
          { detail: 'Qdrant connection refused' },
          { status: 503 },
        ),
      ),
    )

    const errorDeltas: string[] = []
    await expect(
      chatApi.askQuestionStream('Câu hỏi lỗi', 'test-session-1', {
        onDelta: (chunk) => errorDeltas.push(chunk),
      }),
    ).rejects.toThrow('Qdrant connection refused')
    expect(errorDeltas).toEqual([])
  })
})
