import { apiFetch } from './api.js'

async function read(url, signal) {
  const response = await apiFetch(url, { signal })
  if (!response.ok) throw new Error('Nie udało się pobrać klastrów K-Means.')
  return response.json()
}

export async function loadClusters(signal) {
  const runs = await read('/api/ml/runs?algorithm=kmeans&cell_size_m=250&published=true', signal)
  const run = runs.items.find(item => item.parameters?.feature_set === 'counts_six' && item.parameters?.n_clusters === 2)
  if (!run) throw new Error('Brak opublikowanego modelu K-Means dla siatki 250 m i sześciu liczników.')
  const features = []
  let offset = 0, total
  do {
    const page = await read(`/api/cells?cell_size_m=250&run_id=${encodeURIComponent(run.id)}&limit=5000&offset=${offset}`, signal)
    features.push(...page.features)
    offset += page.features.length
    total = page.total
    if (!page.features.length && offset < total) throw new Error('Niepełne dane klastrów.')
  } while (offset < total)
  return { type: 'FeatureCollection', features: features.filter(feature => feature.properties.cluster_label != null) }
}
