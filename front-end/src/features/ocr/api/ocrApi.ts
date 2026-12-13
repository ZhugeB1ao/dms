import { api } from '@/shared/api/http.ts'
import { attachmentsApi } from '@/features/documents/api/attachmentsApi.ts'
import type {
  AttachmentOcrResult,
  OcrAttachmentPage,
  OcrAttachmentQuery,
} from '@/features/ocr/types.ts'

export const ocrApi = {
  list: (params: OcrAttachmentQuery, signal?: AbortSignal) =>
    api
      .get<OcrAttachmentPage>('/documents/ocr-attachments', {
        params,
        signal,
      })
      .then((r) => r.data),
  run: (
    documentId: number,
    attachmentId: number,
    signal?: AbortSignal,
  ): Promise<AttachmentOcrResult> =>
    attachmentsApi.runOcr(documentId, attachmentId, signal),
  getResult: (
    documentId: number,
    attachmentId: number,
    signal?: AbortSignal,
  ): Promise<AttachmentOcrResult> =>
    attachmentsApi.getOcr(documentId, attachmentId, signal),
}
