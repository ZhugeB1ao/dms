import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import FilesPage from '@/features/files/pages/FilesPage.tsx'
import { MAX_FILE_BYTES } from '@/features/files/api/filesApi.ts'

const stored = (id: number, ocrStatus: string, ocrError?: string) => ({
  id,
  title: `Handbook ${id}`,
  originalFileName: `handbook-${id}.pdf`,
  fileSize: 2048,
  uploadDate: '2026-12-14T07:00:00',
  ocrStatus,
  ocrError: ocrError ?? null,
})
let files = [stored(1, 'COMPLETED')]
const calls: string[] = []

const server = setupServer(
  http.get('/api/files', () => HttpResponse.json(files)),
  http.get('/api/files/1/text', () =>
    HttpResponse.json({ text: 'Extracted words' }),
  ),
  http.post('/api/files/upload', () => {
    calls.push('upload')
    files = [...files, stored(2, 'PENDING')]
    return HttpResponse.json({ status: 'success', id: '2' })
  }),
  http.post('/api/files/1/embed', () =>
    HttpResponse.json(
      { status: 'error', error: 'Index queue is down.' },
      { status: 400 },
    ),
  ),
  http.delete('/api/files/1', () => {
    calls.push('delete')
    files = []
    return HttpResponse.json({ status: 'success' })
  }),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
beforeEach(() => {
  files = [stored(1, 'COMPLETED')]
  calls.length = 0
})
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const row = async (title: string) =>
  within((await screen.findByText(title)).closest('tr')!)

it('offers only the actions that fit each OCR status', async () => {
  files = [stored(1, 'PROCESSING'), stored(2, 'FAILED', 'Unreadable scan')]
  render(<FilesPage />)
  const working = await row('Handbook 1')
  expect(working.queryByRole('button', { name: 'Re-run OCR' })).toBeNull()
  expect(working.queryByRole('button', { name: 'View text' })).toBeNull()
  const failed = await row('Handbook 2')
  expect(failed.getByText('Unreadable scan')).toBeVisible()
  expect(failed.getByRole('button', { name: 'Re-run OCR' })).toBeEnabled()
  expect(failed.queryByRole('button', { name: 'Re-index' })).toBeNull()
})

it('rejects unsupported or oversized files before sending them', async () => {
  render(<FilesPage />)
  await screen.findByText('Handbook 1')
  const input = screen.getByLabelText('File (max 100 MB)')
  const submit = screen.getByRole('button', { name: 'Upload' })
  const choose = (file: File) => {
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.submit(submit.closest('form')!)
  }
  choose(new File(['MZ'], 'setup.exe'))
  expect(screen.getByRole('alert')).toHaveTextContent('Unsupported file type')
  const huge = new File(['x'], 'huge.pdf')
  Object.defineProperty(huge, 'size', { value: MAX_FILE_BYTES + 1 })
  choose(huge)
  expect(screen.getByRole('alert')).toHaveTextContent('100 MB')
  expect(calls).toEqual([])
})

it('uploads a file and shows it in the list', async () => {
  const user = userEvent.setup()
  render(<FilesPage />)
  await screen.findByText('Handbook 1')
  await user.upload(
    screen.getByLabelText('File (max 100 MB)'),
    new File(['%PDF'], 'handbook-2.pdf', { type: 'application/pdf' }),
  )
  await user.click(screen.getByRole('button', { name: 'Upload' }))
  expect(await screen.findByText('Handbook 2')).toBeVisible()
  expect(screen.getByText('Uploaded "handbook-2.pdf".')).toBeVisible()
  expect(calls).toEqual(['upload'])
})

it('shows the extracted text and the reason a request failed', async () => {
  const user = userEvent.setup()
  render(<FilesPage />)
  await user.click(await screen.findByRole('button', { name: 'View text' }))
  expect(await screen.findByText('Extracted words')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await user.click(screen.getByRole('button', { name: 'Re-index' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Index queue is down.',
  )
})

it('deletes only after confirmation', async () => {
  const user = userEvent.setup()
  render(<FilesPage />)
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  expect(calls).toEqual([])
  const dialog = within(screen.getByRole('dialog', { name: 'Delete file?' }))
  await user.click(dialog.getByRole('button', { name: 'Delete file' }))
  expect(await screen.findByText('No files yet.')).toBeVisible()
  expect(calls).toEqual(['delete'])
})
