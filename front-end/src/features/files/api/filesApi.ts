// file-service: the Admin's file library that the AI assistant searches.
import { api } from '@/shared/api/http.ts'
import { documentError } from '@/features/documents/api/documentErrors.ts'
import { triggerBlobDownload } from '@/features/documents/api/documentsApi.ts'

export type FileOcrStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'

export interface StoredFile {
  id: number
  title: string
  originalFileName: string
  fileSize: number
  uploadDate: string
  ocrStatus: FileOcrStatus
  ocrError: string | null
}

const extensions = [
  'pdf',
  'docx',
  'txt',
  'png',
  'jpg',
  'jpeg',
  'tif',
  'tiff',
  'bmp',
]
export const FILE_ACCEPT = extensions.map((ext) => `.${ext}`).join(',')
/** The gateway and file-service multipart limit. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024

export function validateFile(file: File | undefined): string | null {
  if (!file?.name) return 'Choose a file.'
  if (!extensions.includes(file.name.split('.').pop()!.toLowerCase()))
    return 'Unsupported file type. Allowed: PDF, DOCX, TXT, PNG, JPG, TIFF, BMP.'
  if (file.size === 0) return 'The file is empty.'
  if (file.size > MAX_FILE_BYTES) return 'File exceeds the 100 MB limit.'
  return null
}

// file-service puts the reason in `error`, unlike the other services' `message`.
export function fileError(caught: unknown): string {
  const response = (
    caught as {
      response?: { status?: number; data?: { error?: unknown } }
    }
  )?.response
  if (typeof response?.data?.error === 'string') return response.data.error
  if (response?.status === 404) return 'This file no longer exists.'
  if (response?.status === 413) return 'File exceeds the 100 MB limit.'
  return documentError(caught).message
}

const slow = { timeout: 120000 }

export const filesApi = {
  list: (signal?: AbortSignal) =>
    api.get<StoredFile[]>('/files', { signal }).then((r) => r.data),
  upload: (file: File, title: string) => {
    const body = new FormData()
    body.append('file', file)
    // The server requires the field and falls back to the file name when empty.
    body.append('title', title)
    return api.post('/files/upload', body, slow)
  },
  remove: (id: number) => api.delete(`/files/${id}`),
  getText: (id: number, signal?: AbortSignal) =>
    api
      .get<{ text: string | null }>(`/files/${id}/text`, { signal })
      .then((r) => r.data.text?.trim() ?? ''),
  runOcr: (id: number) => api.post(`/files/${id}/ocr`),
  reindex: (id: number) => api.post(`/files/${id}/embed`),
  // Needs the session token, so a plain link cannot be used.
  download: async (file: StoredFile) => {
    const { data } = await api.get<Blob>(`/files/download/${file.id}`, {
      ...slow,
      responseType: 'blob',
    })
    triggerBlobDownload(data, file.originalFileName)
  },
}
