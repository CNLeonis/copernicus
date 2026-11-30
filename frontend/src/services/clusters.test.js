import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('loads model and paginated cells from the configured backend on Pages', async () => {
  vi.stubEnv('MODE', 'pages')
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.org')
  // Synthetic API responses; these are not results for Opole.
  const assigned = { type: 'Feature', properties: { cluster_label: 0 } }
  const unassigned = { type: 'Feature', properties: { cluster_label: null } }
  const responses = [
    { items: [{ id: 'synthetic-run', parameters: { feature_set: 'counts_six', n_clusters: 2 } }] },
    { features: [assigned], total: 2 },
    { features: [unassigned], total: 2 },
  ]
  const fetch = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => responses.shift() }))
  vi.stubGlobal('fetch', fetch)
  const { loadClusters } = await import('./clusters.js')
  const signal = new AbortController().signal
  expect(await loadClusters(signal)).toEqual({ type: 'FeatureCollection', features: [assigned] })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.example.org/api/ml/runs?algorithm=kmeans&cell_size_m=250&published=true',
    'https://api.example.org/api/cells?cell_size_m=250&run_id=synthetic-run&limit=5000&offset=0',
    'https://api.example.org/api/cells?cell_size_m=250&run_id=synthetic-run&limit=5000&offset=1',
  ])
  expect(fetch.mock.calls.every(([, options]) => options.signal === signal)).toBe(true)
})
