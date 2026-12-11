export type LngLat = [number, number]

export type LayerType = 'polygon' | 'boundary' | 'point'

export type LayerRole = 'status' | 'scene' | 'footprint' | 'park'

export type LayerLeaf = {
  id: string
  label: string
  type: LayerType
  color: string
  role: LayerRole
  defaultEnabled: boolean
  /** polygon：要素面环数组；boundary：闭合环；point：点位数组 */
  coordinates: LngLat[] | LngLat[][]
  featureLabels?: string[]
  /** 实景配图（相对 base 路径，如 images/scene-xxx.jpg） */
  image?: string
  /** 编年范围（公元年），足迹/公园层用于时间轴过滤 */
  year?: [number, number]
  props: [string, string][]
}

export type LayerGroupNode = {
  id: string
  label: string
  hint: string
  children: LayerLeaf[]
}

/** 千年对望连线：今夜场景 → 北宋足迹 */
export type LinkDecl = {
  from: string
  to: string
  note?: string
}

export type TimelineYear = {
  year: number
  reign: string
  note: string
}

export type DongpoConfig = {
  version: string
  meta: {
    title: string
    dataNote: string
    coordinateSystem: string
    configSource: string
  }
  camera: { center: LngLat; height: number; pitch: number }
  basemaps: { id: string; label: string }[]
  layerTree: LayerGroupNode[]
  links?: LinkDecl[]
  timeline?: { allNote: string; years: TimelineYear[] }
}

export type FeatureCard = {
  label: string
  tag: string
  tone: 'info' | 'warn' | 'success' | 'danger'
  rows: [string, string][]
  image?: string
}

export type LinkItem = {
  fromLabel: string
  toLabel: string
  note: string
}
