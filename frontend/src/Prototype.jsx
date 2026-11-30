import { useEffect, useState } from 'react'
import LocationMap from './components/LocationMap.jsx'
import { analyzeLocation } from './services/analysis.js'
import { apiConfigured, apiFetch } from './services/api.js'

const categories = [
  ['Sklepy spożywcze', 'shops_within_radius', 'nearest_shop_m'],
  ['Szkoły', 'schools_within_radius', 'nearest_school_m'],
  ['Przystanki', 'bus_stops_within_radius', 'nearest_bus_stop_m'],
]
const classes = { high: 'Wysoka', medium: 'Średnia', low: 'Niska', no_data: 'Brak danych' }

export default function Prototype() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('copernicus-theme')
      if (saved === 'light' || saved === 'dark') return saved
    } catch { /* Storage may be unavailable in private sessions. */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('copernicus-theme', theme) } catch { /* Optional preference. */ }
  }, [theme])
  const [point, setPoint] = useState(null)
  const [radius, setRadius] = useState(500)
  const [result, setResult] = useState(null)
  const [cell, setCell] = useState(null)
  const [boundary, setBoundary] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [mapError, setMapError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/api/boundary', { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Nie udało się pobrać granicy Opola.')
        return response.json()
      })
      .then(setBoundary)
      .catch(error => { if (!controller.signal.aborted) setMapError(error.message) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!point || !apiConfigured) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setResult(null)
    setCell(null)
    async function load() {
      try {
        const data = await analyzeLocation(point, {
          source: 'api', radiusM: radius, signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setResult(data)
        const response = await apiFetch(`/api/cells/${encodeURIComponent(data.cell_id)}`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('Wynik dostępny, ale nie udało się pobrać obrysu komórki.')
        const geometry = await response.json()
        if (!controller.signal.aborted) setCell(geometry)
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => controller.abort()
  }, [point, radius])

  function selectPoint(next) {
    setResult(null)
    setCell(null)
    setError('')
    setPoint(next)
  }

  const features = result?.point_features ?? {}
  const absent = categories.filter(([, count]) => features[count] === 0)
  const unknown = categories.filter(([, count]) => features[count] == null)
  const kmeans = result?.clustering?.find(item => item.algorithm === 'kmeans')

  return <div className="atlas-app" data-theme={theme}>
    <header className="atlas-header">
      <a className="atlas-brand" href="#atlas-main"><span aria-hidden="true">c.</span>copernicus <small>ATLAS MIEJSKI</small></a>
      <div className="header-actions"><span className="city-tag">Opole, Polska</span>
        <button type="button" className="theme-toggle" role="switch" aria-checked={theme === 'dark'} aria-label="Tryb nocny"
          onClick={() => setTheme(current => current === 'dark' ? 'light' : 'dark')}>
          <span aria-hidden="true">{theme === 'dark' ? '☾' : '☀'}</span>
          <span>{theme === 'dark' ? 'Noc' : 'Dzień'}</span><span className="switch-track" aria-hidden="true"><span /></span>
        </button>
      </div>
    </header>
    <main id="atlas-main" className="prototype">
    <aside className="panel">
      <div className="panel-intro"><span className="eyebrow">Odkrywaj Opole</span>
      <h1>Co masz<br />w swojej okolicy?</h1>
      <p>Wybierz punkt na mapie i sprawdź dostępność codziennych usług.</p></div>
      <section className="location-section">
        <h2>Wybrany punkt</h2>
        <p>{point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : 'Nie wybrano punktu.'}</p>
        <label htmlFor="radius">Promień wokół punktu</label>
        <select id="radius" value={radius} disabled={!apiConfigured} onChange={event => {
          setResult(null); setCell(null); setRadius(Number(event.target.value))
        }}>
          {[250, 500, 1000].map(value => <option key={value} value={value}>{value} m</option>)}
        </select>
        <p className="note">Okrąg na mapie: zasięg w linii prostej.</p>
      </section>
      <div aria-live="polite" aria-busy={loading}>
        {loading && <p role="status">Obliczanie dostępności…</p>}
        {error && <p role="alert" className="error">{error}</p>}
        {result && <>
          <section className="verdict-section">
            <h2>Ocena punktu w promieniu {result.point_assessment?.radius_m ?? result.radius_m} m</h2>
            <p className="verdict-value"><span>Ocena według reguł GIS: </span><strong>{classes[result.point_assessment?.accessibility_class] ?? 'Brak danych'}</strong>.</p>
            <p className="note">Ocena dotyczy klikniętego punktu i wybranego promienia.</p>
            <details><summary>Jak powstaje ocena?</summary>
              <p>Niska — w wybranym promieniu brakuje co najmniej dwóch kategorii usług; średnia — brakuje jednej; wysoka — znaleziono wszystkie trzy. Jeśli brakuje danych i nie można rozstrzygnąć oceny, wynik to „Brak danych”.</p>
            </details>
          </section>
          <section>
            <h2>Usługi do {result.radius_m} m od punktu</h2>
            <table>
              <thead><tr><th>Usługa</th><th>Liczba</th><th>Najbliższa</th></tr></thead>
              <tbody>{categories.map(([name, count, distance]) => <tr key={count}>
                <th>{name}</th><td>{features[count] ?? 'Brak danych'}</td>
                <td>{features[distance] == null ? 'Brak danych' : `${Math.round(features[distance])} m`}</td>
              </tr>)}</tbody>
            </table>
            <p>{absent.length ? `W danych brak w tym promieniu: ${absent.map(([name]) => name.toLowerCase()).join(', ')}.`
              : unknown.length ? 'Braki danych uniemożliwiają pełną ocenę tego promienia.'
                : 'W tym promieniu znaleziono obiekty każdej z trzech kategorii.'}</p>
            {unknown.length > 0 && <p>Brak danych dla: {unknown.map(([name]) => name.toLowerCase()).join(', ')}.</p>}
            <p className="note">Odległość do najbliższej usługi może przekraczać wybrany promień. Brak w danych nie dowodzi rzeczywistego braku usługi.</p>
          </section>

          <section className="model-section">
            <h2>Klaster komórki {result.cell_size_m} m</h2>
            <p>K-Means, 6 liczników: {kmeans ? `grupa ${kmeans.cluster_label}` : 'brak przypisania'}.</p>
            <p className="note">Pomarańczowy obrys pokazuje komórkę modelu. Klaster dotyczy komórki, a ocena powyżej — klikniętego punktu. Numer grupy nie oznacza jakości.</p>
          </section>
          {result.warnings?.length > 0 && <p className="error">Wynik zawiera ograniczenia danych. <small>{result.warnings.join(', ')}</small></p>}
        </>}
      </div>
      <p className="note">Analiza dostępności usług nie wyznacza najlepszej działki pod budowę i nie ocenia jakości życia.</p>
      <small>Dane: OSM, Overture Maps i MZK Opole. <a href="https://www.mzkopole.pl/o-firmie/otwarte-dane/">Źródło MZK</a>. Dane MZK przetworzono do analizy przystanków; MZK nie odpowiada za wyniki analizy.</small>
    </aside>
    <div className="map-area">
      <p id="map-help">Kliknij w granicach Opola</p>
      {mapError && <p role="alert" className="error">{mapError}</p>}
      <LocationMap theme={theme} point={point} onSelect={selectPoint} radius={radius} boundary={boundary} cell={cell} />
    </div>
  </main>
    <footer className="atlas-footer"><span>Copernicus · miejski atlas dostępności</span><span>Opole / OSM · Overture · MZK</span></footer>
  </div>
}
