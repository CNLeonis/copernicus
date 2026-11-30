import { expect, it } from 'vitest'
import { intersectsCoverage } from './tileCoverage.js'
const polygon = coordinates => ({ type: 'Polygon', coordinates: [coordinates] })
const tile = { x: 1, y: 1, z: 2 } // longitude -90..0, latitude 0..66.5
it('skips a tile completely outside the area', () => {
  expect(intersectsCoverage(tile, polygon([[10,10],[20,10],[20,20],[10,20],[10,10]]))).toBe(false)
})
it('keeps tiles containing even a small part of the area', () => {
  expect(intersectsCoverage(tile, polygon([[-50,10],[-49,10],[-49,11],[-50,11],[-50,10]]))).toBe(true)
})
it('keeps tiles wholly covered by the area', () => {
  expect(intersectsCoverage(tile, polygon([[-100,-10],[10,-10],[10,70],[-100,70],[-100,-10]]))).toBe(true)
})
it('keeps tiles crossed by thin polygons with no vertices inside', () => {
  expect(intersectsCoverage(tile, polygon([[-100,10],[10,10],[10,11],[-100,11],[-100,10]]))).toBe(true)
})
