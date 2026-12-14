import { api } from '@/shared/api/http.ts'
import type {
  DocumentLinksResponse,
  DocumentRecipient,
  DocumentReplyLink,
  RecipientInput,
} from '@/features/documents/types.ts'

export const outgoingDocumentsApi = {
  listRecipients: (documentId: number, signal?: AbortSignal) =>
    api
      .get<DocumentRecipient[]>(`/documents/${documentId}/recipients`, {
        signal,
      })
      .then((r) => r.data),

  addRecipient: (
    documentId: number,
    input: RecipientInput,
    signal?: AbortSignal,
  ) =>
    api
      .post<DocumentRecipient>(`/documents/${documentId}/recipients`, input, {
        signal,
      })
      .then((r) => r.data),

  updateRecipient: (
    documentId: number,
    recipientId: number,
    input: RecipientInput,
    signal?: AbortSignal,
  ) =>
    api
      .put<DocumentRecipient>(
        `/documents/${documentId}/recipients/${recipientId}`,
        input,
        { signal },
      )
      .then((r) => r.data),

  removeRecipient: async (
    documentId: number,
    recipientId: number,
    signal?: AbortSignal,
  ): Promise<void> => {
    await api.delete(`/documents/${documentId}/recipients/${recipientId}`, {
      signal,
    })
  },

  markRecipientSent: (
    documentId: number,
    recipientId: number,
    sentDate?: string,
    signal?: AbortSignal,
  ) =>
    api
      .patch<DocumentRecipient>(
        `/documents/${documentId}/recipients/${recipientId}/sent`,
        sentDate ? { sentDate } : {},
        { signal },
      )
      .then((r) => r.data),

  listLinks: (documentId: number, signal?: AbortSignal) =>
    api
      .get<DocumentLinksResponse>(`/documents/${documentId}/links`, { signal })
      .then((r) => r.data),

  addReplyLink: (
    documentId: number,
    targetDocumentId: number,
    signal?: AbortSignal,
  ) =>
    api
      .post<DocumentReplyLink>(
        `/documents/${documentId}/links`,
        { targetDocumentId, linkType: 'REPLY' },
        { signal },
      )
      .then((r) => r.data),

  removeReplyLink: async (
    documentId: number,
    linkId: number,
    signal?: AbortSignal,
  ): Promise<void> => {
    await api.delete(`/documents/${documentId}/links/${linkId}`, { signal })
  },
}
