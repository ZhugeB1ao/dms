export const env = {
  // Always false in the app. Tests switch it on to run against src/mocks.
  mockEnabled: false,
  apiBaseUrl:
    import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.DEV ? '/api' : 'http://localhost:9090/api'),
}
