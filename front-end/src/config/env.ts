const mockEnabled =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCKS === 'true'

export const env = {
  mockEnabled,
  // Keep missed requests outside Vite's /api proxy if the worker stops.
  apiBaseUrl: mockEnabled
    ? '/__mock/api'
    : import.meta.env.VITE_API_BASE_URL ||
      (import.meta.env.DEV ? '/api' : 'http://localhost:9090/api'),
}
