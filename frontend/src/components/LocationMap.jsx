import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import fadeBuffers from '../assets/opole-fade.json'
import { loadClusters } from '../services/clusters.js'
import { apiFetch } from '../services/api.js'
import { intersectsCoverage } from '../services/tileCoverage.js'

// Empty elements outside coverage avoid creating network requests or decoded images.
const OpoleTileLayer = L.TileLayer.extend({
  createTile(coords, done) {
    if (intersectsCoverage(coords, fadeBuffers.at(-1))) {
      return L.TileLayer.prototype.createTile.call(this, coords, done)
    }
    const empty = document.createElement('div')
    queueMicrotask(() => done(null, empty))
    return empty
  },
})

const OPOLE = [50.675, 17.921]
const serviceStyles = {
  shop: { label: 'Sklepy spożywcze', color: '#d55e00' },
  school: { label: 'Szkoły', color: '#7851a9' },
  bus_stop: { label: 'Przystanki', color: '#008060' },
}
const pointIcon = L.divIcon({
  className: 'selected-pin',
  html: '<span></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
})
const stopIcon = L.divIcon({
  className: 'bus-stop-symbol',
  iconSize: [24, 18],
  iconAnchor: [12, 9],
})

export default function LocationMap({ point, onSelect, radius = 500, boundary, cell, theme = 'light' }) {
  const [showClusters, setShowClusters] = useState(false)
  const [clusterLoading, setClusterLoading] = useState(false)
  const [clusterError, setClusterError] = useState('')
  const clusterCache = useRef(null)
  const container = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const onSelectRef = useRef(onSelect)
  const [tileError, setTileError] = useState(false)
  const [serviceError, setServiceError] = useState(false)
  onSelectRef.current = onSelect

  useEffect(() => {
    const map = L.map(container.current, {
      minZoom: 11, maxBoundsViscosity: 1,
    }).setView(OPOLE, 14)
    mapRef.current = map
    const tiles = new OpoleTileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      noWrap: true,
      keepBuffer: 1,
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map)
    tiles.on('tileerror', () => setTileError(true))
    tiles.on('load', () => {
      // A failed tile stays marked as failed until a later successful load.
      const failed = container.current?.querySelector('.leaflet-tile:not(.leaflet-tile-loaded)')
      if (!failed) setTileError(false)
    })
    map.on('click', ({ latlng }) => {
      const location = latlng.wrap()
      onSelectRef.current({ latitude: location.lat, longitude: location.lng })
    })
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const map = mapRef.current
    const layer = L.layerGroup().addTo(map)
    const serviceRenderer = L.canvas({ padding: 0.3 }).addTo(map)
    const points = L.layerGroup()
    const buildings = L.layerGroup()
    const buildingTooltips = new Map()
    function updateZoom() {
      const detailed = map.getZoom() >= 16
      layer.removeLayer(detailed ? points : buildings)
      layer.addLayer(detailed ? buildings : points)
    }
    map.on('zoomend', updateZoom)
    updateZoom()
    async function loadServices() {
      try {
        let offset = 0
        let total
        do {
          const response = await apiFetch(`/api/services?include_buildings=true&limit=5000&offset=${offset}`, {
            signal: controller.signal,
          })
          if (!response.ok) throw new Error('Services unavailable')
          const data = await response.json()
          if (controller.signal.aborted) return
          for (const feature of data.features) {
            const style = serviceStyles[feature.properties.category]
            if (!style) continue
            const [lon, lat] = feature.geometry.coordinates
            const tooltip = document.createElement('span')
            tooltip.textContent = `${style.label}: ${feature.properties.name || 'bez nazwy'}`
            if (feature.properties.category === 'bus_stop') {
              L.circleMarker([lat, lon], {
                renderer: serviceRenderer, radius: 4, color: '#fff', weight: 1,
                fillColor: style.color, fillOpacity: 1,
              }).bindTooltip(tooltip.cloneNode(true)).addTo(points)
              L.marker([lat, lon], { icon: stopIcon, keyboard: false, bubblingMouseEvents: true })
                .bindTooltip(tooltip).addTo(buildings)
              continue
            }
            const marker = L.circleMarker([lat, lon], {
              renderer: serviceRenderer, radius: 5, color: '#fff', weight: 1,
              fillColor: style.color, fillOpacity: 1,
            }).bindTooltip(tooltip)
            const geometry = feature.properties.building_geometry
            if (!geometry) {
              marker.addTo(layer)
              continue
            }
            marker.addTo(points)
            const key = JSON.stringify([feature.properties.category, geometry])
            const existingTooltip = buildingTooltips.get(key)
            if (existingTooltip) {
              existingTooltip.textContent += `; ${feature.properties.name || 'bez nazwy'}`
            } else {
              const buildingTooltip = tooltip.cloneNode(true)
              buildingTooltip.textContent += ' (budynek z usługą)'
              buildingTooltips.set(key, buildingTooltip)
              L.geoJSON(geometry, {
                style: { color: style.color, weight: 2, fillColor: style.color, fillOpacity: 0.35 },
              }).bindTooltip(buildingTooltip).addTo(buildings)
            }
          }
          offset += data.features.length
          total = data.total
          if (!data.features.length && offset < total) throw new Error('Incomplete services')
        } while (offset < total)
        setServiceError(false)
      } catch {
        if (!controller.signal.aborted) {
          layer.clearLayers()
          setServiceError(true)
        }
      }
    }
    loadServices()
    return () => { controller.abort(); map.off('zoomend', updateZoom); layer.remove(); serviceRenderer.remove() }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !point) return
    const position = [point.latitude, point.longitude]
    if (markerRef.current) markerRef.current.setLatLng(position)
    else markerRef.current = L.marker(position, {
      icon: pointIcon, title: 'Wybrany punkt', alt: 'Wybrany punkt',
    }).addTo(map)
    map.setView(position, Math.max(map.getZoom(), 14))
  }, [point])

  useEffect(() => {
    if (!mapRef.current || !point) return
    const circle = L.circle([point.latitude, point.longitude], {
      radius, color: '#135ab5', weight: 2, fillOpacity: 0.08, interactive: false,
    }).addTo(mapRef.current)
    return () => circle.remove()
  }, [point, radius])

  useEffect(() => {
    if (!mapRef.current || !boundary) return
    const map = mapRef.current
    const bounds = L.geoJSON(boundary).getBounds()
    map.setMaxBounds(bounds.pad(0.15))
    const minimumZoom = Math.max(11, map.getBoundsZoom(bounds.pad(0.08)))
    map.setMinZoom(minimumZoom)
    const pane = map.getPane('cityMask') || map.createPane('cityMask')
    pane.style.zIndex = '450'
    pane.style.pointerEvents = 'none'
    // Leaflet clips SVG paths to a viewport-sized renderer by default.
    // Render a full extra viewport on every side so dragging cannot expose
    // unmasked strips before Leaflet redraws paths on moveend.
    const maskRenderer = L.svg({ pane: 'cityMask', padding: 1 }).addTo(map)
    // Buffers follow Opole's real boundary in metric CRS EPSG:2180.
    // Seventeen simplified 1 km bands fade the basemap over 17 km.
    const mask = L.layerGroup().addTo(map)
    function rings(geometry) {
      const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]
      return polygons.flatMap(polygon => polygon.map(ring => ring.map(([lon, lat]) => [lat, lon])))
    }
    for (let index = 1; index < fadeBuffers.length; index++) {
      const t = (index - 0.5) / (fadeBuffers.length - 1)
      L.polygon([...rings(fadeBuffers[index]), ...rings(fadeBuffers[index - 1])], {
        pane: 'cityMask', renderer: maskRenderer, stroke: false, fillRule: 'evenodd',
        fillOpacity: t * t * (3 - 2 * t), className: 'city-outside-mask', interactive: false,
      }).addTo(mask)
    }
    L.polygon([
      [[-85, -180], [-85, 180], [85, 180], [85, -180]], ...rings(fadeBuffers.at(-1)),
    ], { pane: 'cityMask', renderer: maskRenderer, stroke: false, fillRule: 'evenodd',
      fillOpacity: 1, className: 'city-outside-mask', interactive: false,
    }).addTo(mask)
    const layer = L.geoJSON(boundary, {
      style: { color: '#444', weight: 2, fillOpacity: 0 }, interactive: false,
    }).addTo(mapRef.current)
    mapRef.current.fitBounds(layer.getBounds(), { animate: false })
    return () => { layer.remove(); mask.remove(); maskRenderer.remove() }
  }, [boundary])

  useEffect(() => {
    if (!mapRef.current || !cell) return
    const layer = L.geoJSON(cell, {
      style: { color: '#d07800', weight: 3, fillOpacity: 0.06 }, interactive: false,
    }).addTo(mapRef.current)
    return () => layer.remove()
  }, [cell])

  useEffect(() => {
    if (!showClusters) { setClusterLoading(false); return }
    const map = mapRef.current
    const controller = new AbortController()
    const pane = map.getPane('clusters') || map.createPane('clusters')
    pane.style.zIndex = '350'
    const renderer = L.canvas({ pane: 'clusters', padding: 0.3 }).addTo(map)
    let layer
    setClusterLoading(true)
    setClusterError('')
    async function show() {
      try {
        const data = clusterCache.current || await loadClusters(controller.signal)
        if (controller.signal.aborted) return
        clusterCache.current = data
        layer = L.geoJSON(data, {
          renderer,
          style: feature => ({
            color: feature.properties.cluster_label === 0 ? '#2d8fbe' : '#d66b9b',
            weight: 0.5, fillOpacity: 0.35,
          }),
          interactive: false,
        }).addTo(map)
      } catch (error) {
        if (!controller.signal.aborted) setClusterError(error.message)
      } finally {
        if (!controller.signal.aborted) setClusterLoading(false)
      }
    }
    show()
    return () => { controller.abort(); layer?.remove(); renderer.remove() }
  }, [showClusters])

  return (
    <div className="map-shell" data-theme={theme}>
      <div ref={container} className="map" role="region" aria-label="Mapa Opola" aria-describedby="map-help" />
      <details className="map-legend" aria-label="Legenda mapy">
        <summary>Warstwy i legenda</summary>
        <ul>
          {Object.entries(serviceStyles).map(([key, style]) => <li key={key}>
            <span className={key === 'bus_stop' ? 'legend-stop' : 'legend-building'} style={{ backgroundColor: style.color }} aria-hidden="true" />
            {style.label}
          </li>)}
          <li><span className="legend-radius" aria-hidden="true" />Zasięg analizy</li>
          <li><span className="legend-cell" aria-hidden="true" />Komórka modelu</li>
          {showClusters && <>
            <li><span style={{ background: '#2d8fbe' }} aria-hidden="true" />Klaster 0</li>
            <li><span style={{ background: '#d66b9b' }} aria-hidden="true" />Klaster 1</li>
          </>}
        </ul>
        <small>Przy oddaleniu: punkty usług.<br />Po przybliżeniu: obrysy budynków i prostokąty przystanków.</small>
        {serviceError && <p role="alert">Nie udało się pobrać punktów usług.</p>}
      </details>
      <div className="map-toolbar">
        <button type="button" className="map-button cluster-toggle" aria-pressed={showClusters}
          onClick={() => setShowClusters(current => !current)}>
          {showClusters ? 'Ukryj klastry K-Means' : 'Pokaż klastry K-Means'}
        </button>
        {showClusters && <div className="cluster-caption" role="status">
          {clusterLoading ? 'Wczytywanie klastrów…' : clusterError || 'K-Means · siatka 250 m · 6 liczników · k=2'}
          {!clusterLoading && !clusterError && <small><span style={{ color: '#2d8fbe' }}>● Klaster 0</span> · <span style={{ color: '#d66b9b' }}>● Klaster 1</span> · Numer nie oznacza jakości.</small>}
        </div>}
      </div>
      {tileError && <p className="map-error" role="status">Nie udało się pobrać części mapy. Sprawdź połączenie z internetem.</p>}
    </div>
  )
}
