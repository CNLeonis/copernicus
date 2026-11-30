// Test a tile rectangle against geographic polygon outlines before fetching it.
function inside([x, y], ring) {
  let result = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j]
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) result = !result
  }
  return result
}

function segmentHitsBox(a, b, west, south, east, north) {
  let low = 0, high = 1
  for (const [start, delta, min, max] of [
    [a[0], b[0] - a[0], west, east], [a[1], b[1] - a[1], south, north],
  ]) {
    if (delta === 0) { if (start < min || start > max) return false }
    else {
      const first = (min - start) / delta, last = (max - start) / delta
      low = Math.max(low, Math.min(first, last))
      high = Math.min(high, Math.max(first, last))
      if (low > high) return false
    }
  }
  return true
}

export function intersectsCoverage({ x, y, z }, geometry) {
  const n = 2 ** z
  const latitude = row => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / n))) * 180 / Math.PI
  const west = x / n * 360 - 180, east = (x + 1) / n * 360 - 180
  const north = latitude(y), south = latitude(y + 1)
  const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]
  return polygons.some(([ring]) => {
    if ([[west, south], [west, north], [east, south], [east, north]].some(point => inside(point, ring))) return true
    return ring.some((point, index) => segmentHitsBox(point, ring[(index + 1) % ring.length], west, south, east, north))
  })
}
