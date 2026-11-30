import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('keeps local requests on the Vite API proxy', async () => {
  vi.stubEnv('MODE', 'test')
  vi.stubEnv('VITE_API_BASE_URL', '')
  const fetch = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetch)
  const { apiFetch } = await import('./api.js')
  await apiFetch('/api/boundary')
  expect(fetch).toHaveBeenCalledWith('/api/boundary', undefined)
})

it('sends JSON requests and cancellation signals to the configured backend', async () => {
  vi.stubEnv('MODE', 'pages')
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.org/')
  const fetch = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetch)
  const { apiFetch } = await import('./api.js')
  const options = { method: 'POST', body: '{}', signal: new AbortController().signal }
  await apiFetch('/api/analyze-location', options)
  expect(fetch).toHaveBeenCalledWith('https://api.example.org/api/analyze-location', options)
})

it('does not request nonexistent Pages API endpoints when no backend is configured', async () => {
  vi.stubEnv('MODE', 'pages')
  vi.stubEnv('VITE_API_BASE_URL', '')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const { apiConfigured, apiFetch } = await import('./api.js')
  expect(apiConfigured).toBe(false)
  await expect(apiFetch('/api/boundary')).rejects.toThrow('serwer analityczny')
  expect(fetch).not.toHaveBeenCalled()
})
