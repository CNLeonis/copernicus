const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')

export const apiConfigured = import.meta.env.MODE !== 'pages' || Boolean(apiBaseUrl)

export async function apiFetch(path, options) {
  if (!apiConfigured) {
    throw new Error('Analizy są niedostępne — serwer analityczny nie został jeszcze podłączony.')
  }
  return fetch(`${apiBaseUrl}${path}`, options)
}
