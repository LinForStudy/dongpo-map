import type { LayerLeaf, LngLat } from './types'

/** 射线法：点是否在面环内（经纬度平面近似，演示数据量级下足够） */
export function pointInPolygon(point: LngLat, ring: LngLat[]): boolean {
  const [x, y] = point
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/** 顶点平均近似质心，演示用途足够 */
export function polygonCentroid(ring: LngLat[]): LngLat {
  const sum = ring.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]] as LngLat, [0, 0] as LngLat)
  return [sum[0] / ring.length, sum[1] / ring.length]
}

/** 把图层声明归一成「可参与叠置分析的面环列表」 */
export function leafRings(leaf: LayerLeaf): LngLat[][] {
  if (leaf.type === 'polygon') return leaf.coordinates as LngLat[][]
  if (leaf.type === 'boundary') return [leaf.coordinates as LngLat[]]
  return []
}
