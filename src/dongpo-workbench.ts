import { polygonCentroid } from './geo'
import { createTdtAnnotationProvider, createTdtImageProvider, createTdtVectorProvider } from './tdt'
import type { LayerLeaf, LinkDecl, LngLat, DongpoConfig } from './types'

const ROLE_HEIGHT: Record<string, number> = { status: 20, scene: 55, footprint: 38, park: 30 }

type ViewerHandle = { viewer: any; base: any; anno: any }

export class DongpoWorkbench {
  private Cesium: any
  private main: ViewerHandle | null = null
  private swipeView: ViewerHandle | null = null
  private mainGroups = new Map<string, any[]>()
  private swipeGroups = new Map<string, any[]>()
  private leafMap = new Map<string, LayerLeaf>()
  private mainLinks = new Map<string, any[]>()
  private enabled = new Set<string>()
  private mode: 'browse' | 'swipe' = 'browse'
  private basemapId = 'img'
  private config: DongpoConfig | null = null
  private pickHandler: any
  private syncingCamera = false
  private yearFilter: number | null = null
  private pulse: any = null
  private pulseId: string | null = null
  private resize?: ResizeObserver
  private mainHost: HTMLElement
  private swipeHost: HTMLElement
  private token: string
  private onSelect: (leaf: LayerLeaf) => void
  private onStatus: (text: string) => void
  private ready: Promise<void>

  constructor(mainHost: HTMLElement, swipeHost: HTMLElement, token: string, onSelect: (leaf: LayerLeaf) => void, onStatus: (text: string) => void) {
    this.mainHost = mainHost
    this.swipeHost = swipeHost
    this.token = token
    this.onSelect = onSelect
    this.onStatus = onStatus
    this.ready = this.init()
  }

  private async init() {
    try {
      const module = await import('cesium') as Record<string, any>
      this.Cesium = { ...module }
      ;(window as any).__dongpo = this
      this.main = this.createViewer(this.mainHost)
      this.swipeView = this.createViewer(this.swipeHost)
      this.pickHandler = new this.Cesium.ScreenSpaceEventHandler(this.main.viewer.scene.canvas)
      this.pickHandler.setInputAction((click: any) => this.handlePick(click), this.Cesium.ScreenSpaceEventType.LEFT_CLICK)
      // 双向相机同步：任一 viewer 视角变化，都把姿态拷给另一个（对称、带重入保护）
      ;[this.main, this.swipeView].forEach((handle, index) => {
        const fromMain = index === 0
        handle.viewer.camera.changed.addEventListener(() => this.syncCamera(fromMain))
        handle.viewer.camera.moveEnd.addEventListener(() => this.syncCamera(fromMain))
        handle.viewer.camera.percentageChanged = 0.004
      })
      this.resize = new ResizeObserver(() => {
        this.main?.viewer.resize()
        this.swipeView?.viewer.resize()
      })
      this.resize.observe(this.mainHost)
      this.onStatus('就绪 · 在左侧勾选场景，把一千年叠到同一片湖上')
    } catch (error) {
      this.onStatus(`三维引擎加载失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private createViewer(host: HTMLElement): ViewerHandle {
    const c = this.Cesium
    const viewer = new c.Viewer(host, {
      baseLayer: false, baseLayerPicker: false, animation: false, timeline: false,
      geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
      fullscreenButton: false, infoBox: false, selectionIndicator: false, shouldAnimate: false,
    })
    viewer.scene.globe.depthTestAgainstTerrain = false
    viewer.scene.globe.enableLighting = false
    viewer.scene.fog.enabled = false
    viewer.scene.skyAtmosphere.show = false
    const handle: ViewerHandle = { viewer, base: null, anno: null }
    handle.anno = viewer.imageryLayers.addImageryProvider(createTdtAnnotationProvider(c, this.token))
    this.applyBasemap(handle)
    handle.anno.errorEvent.addEventListener((err: any) => this.onStatus(`注记瓦片异常：${err?.message ?? err}`))
    return handle
  }

  private applyBasemap(handle: ViewerHandle) {
    const c = this.Cesium
    if (handle.base) handle.viewer.imageryLayers.remove(handle.base)
    const provider = this.basemapId === 'vec'
      ? createTdtVectorProvider(c, this.token)
      : createTdtImageProvider(c, this.token)
    provider.errorEvent.addEventListener((err: any) => this.onStatus(`底图瓦片异常：${err?.message ?? err}`))
    handle.base = handle.viewer.imageryLayers.addImageryProvider(provider, 0)
  }

  async loadConfig(config: DongpoConfig) {
    await this.ready
    if (!this.main || !this.swipeView) return
    this.config = config
    const leaves: LayerLeaf[] = []
    config.layerTree.forEach((group) => group.children.forEach((leaf) => {
      leaves.push(leaf)
      this.leafMap.set(leaf.id, leaf)
    }))
    this.buildEntities(this.main.viewer, this.mainGroups, leaves)
    this.buildEntities(this.swipeView.viewer, this.swipeGroups, leaves.filter((leaf) => leaf.role !== 'status'))
    if (config.links?.length) this.buildLinks(this.main.viewer, config.links)
    leaves.forEach((leaf) => { if (leaf.defaultEnabled) this.enabled.add(leaf.id) })
    this.applyVisibility()
    this.resetView()
  }

  private buildEntities(viewer: any, groups: Map<string, any[]>, leaves: LayerLeaf[]) {
    leaves.forEach((leaf) => {
      const list: any[] = []
      if (leaf.type === 'polygon') this.buildPolygonLeaf(viewer, list, leaf)
      else if (leaf.type === 'boundary') this.buildBoundaryLeaf(viewer, list, leaf)
      else this.buildPointLeaf(viewer, list, leaf)
      groups.set(leaf.id, list)
    })
  }

  private buildPolygonLeaf(viewer: any, list: any[], leaf: LayerLeaf) {
    const c = this.Cesium
    const rings = leaf.coordinates as LngLat[][]
    const height = ROLE_HEIGHT[leaf.role] ?? 30
    rings.forEach((ring, index) => {
      const fill = viewer.entities.add({
        dongpoLayerId: leaf.id,
        polygon: {
          hierarchy: c.Cartesian3.fromDegreesArrayHeights(ring.flatMap(([lng, lat]) => [lng, lat, height])),
          perPositionHeight: true,
          material: c.Color.fromCssColorString(leaf.color).withAlpha(leaf.role === 'status' ? .22 : .2),
          outline: false,
        },
      })
      list.push(fill)
      list.push(viewer.entities.add({
        dongpoLayerId: leaf.id,
        polyline: {
          positions: c.Cartesian3.fromDegreesArrayHeights([...ring, ring[0]].flatMap(([lng, lat]) => [lng, lat, height])),
          width: 2.5,
          material: c.Color.fromCssColorString(leaf.color).withAlpha(.9),
        },
      }))
      const center = polygonCentroid(ring)
      const text = leaf.featureLabels?.[index] ?? leaf.label
      list.push(viewer.entities.add({
        dongpoLayerId: leaf.id,
        position: c.Cartesian3.fromDegrees(center[0], center[1], height + 8),
        label: this.makeLabel(text, leaf.color),
      }))
    })
  }

  private buildBoundaryLeaf(viewer: any, list: any[], leaf: LayerLeaf) {
    const c = this.Cesium
    const ring = leaf.coordinates as LngLat[]
    const height = ROLE_HEIGHT[leaf.role] ?? 40
    list.push(viewer.entities.add({
      dongpoLayerId: leaf.id,
      polyline: {
        positions: c.Cartesian3.fromDegreesArrayHeights([...ring, ring[0]].flatMap(([lng, lat]) => [lng, lat, height])),
        width: 3.5,
        material: new c.PolylineDashMaterialProperty({ color: c.Color.fromCssColorString(leaf.color), dashLength: 16 }),
      },
    }))
    const center = polygonCentroid(ring)
    const text = leaf.featureLabels?.[0] ?? leaf.label
    list.push(viewer.entities.add({
      dongpoLayerId: leaf.id,
      position: c.Cartesian3.fromDegrees(center[0], center[1], height + 8),
      label: this.makeLabel(text, leaf.color),
    }))
    // 夜游环线上匀速巡游的宫灯船（页面时钟驱动，约 90 秒一圈）
    list.push(...this.makeBoat(viewer, ring, height, leaf))
  }

  /** 宫灯船：沿环线按累计弧长匀速移动的 CallbackProperty 点位 */
  private makeBoat(viewer: any, ring: LngLat[], height: number, leaf: LayerLeaf): any[] {
    const c = this.Cesium
    const segs: { a: LngLat; b: LngLat; len: number }[] = []
    let total = 0
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const dx = (b[0] - a[0]) * 111000 * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180)
      const dy = (b[1] - a[1]) * 111000
      const len = Math.sqrt(dx * dx + dy * dy)
      segs.push({ a, b, len })
      total += len
    }
    const period = 90_000
    const position = new c.CallbackProperty(() => {
      const dist = ((Date.now() % period) / period) * total
      let acc = 0
      for (const seg of segs) {
        if (acc + seg.len >= dist) {
          const t = seg.len > 0 ? (dist - acc) / seg.len : 0
          return c.Cartesian3.fromDegrees(
            seg.a[0] + (seg.b[0] - seg.a[0]) * t,
            seg.a[1] + (seg.b[1] - seg.a[1]) * t,
            height)
        }
        acc += seg.len
      }
      return c.Cartesian3.fromDegrees(ring[0][0], ring[0][1], height)
    }, false)
    return [viewer.entities.add({
      dongpoLayerId: leaf.id,
      position,
      point: { pixelSize: 9, color: c.Color.fromCssColorString('#ffd98c'), outlineColor: c.Color.fromCssColorString(leaf.color), outlineWidth: 2 },
      label: this.makeLabel('夜游船', '#ffd98c', 11),
    })]
  }

  private buildPointLeaf(viewer: any, list: any[], leaf: LayerLeaf) {
    const c = this.Cesium
    const points = leaf.coordinates as LngLat[]
    points.forEach((pt) => {
      list.push(viewer.entities.add({
        dongpoLayerId: leaf.id,
        position: c.Cartesian3.fromDegrees(pt[0], pt[1], ROLE_HEIGHT[leaf.role] ?? 50),
        point: { pixelSize: 13, color: c.Color.fromCssColorString(leaf.color), outlineColor: c.Color.WHITE, outlineWidth: 2.5 },
        label: this.makeLabel(leaf.label, leaf.role === 'scene' ? '#f2cf7a' : leaf.role === 'park' ? '#a9d8b0' : '#e6dcc0', 13),
      }))
    })
  }

  /** 千年对望连线：今夜场景 → 北宋足迹，流光金线（对望由配置 links 声明） */
  private buildLinks(viewer: any, links: LinkDecl[]) {
    const c = this.Cesium
    const posOf = (id: string): LngLat | null => {
      const leaf = this.leafMap.get(id)
      if (!leaf || leaf.type !== 'point') return null
      return (leaf.coordinates as LngLat[])[0]
    }
    links.forEach((link) => {
      const a = posOf(link.from)
      const b = link.to ? posOf(link.to) : null
      if (!a || !b) return
      // id 公式须与 main.ts recomputeLinks 保持一致
      const id = link.from + '->' + link.to
      const positions = c.Cartesian3.fromDegreesArrayHeights([a[0], a[1], 75, b[0], b[1], 75])
      this.mainLinks.set(id, [
        // 流光底衬：宽幅鎏金光晕垫在虚线下，夜色里的金线
        viewer.entities.add({
          dongpoLinkId: id,
          polyline: {
            positions,
            width: 5,
            material: new c.PolylineGlowMaterialProperty({
              color: c.Color.fromCssColorString('#ffd166').withAlpha(.5),
              glowPower: .18,
            }),
          },
        }),
        viewer.entities.add({
          dongpoLinkId: id,
          polyline: {
            positions,
            width: 2,
            material: new c.PolylineDashMaterialProperty({
              color: c.Color.fromCssColorString('#ffd166').withAlpha(.85),
              dashLength: 18,
            }),
          },
        }),
      ])
    })
  }

  private makeLabel(text: string, color: string, size = 12) {
    const c = this.Cesium
    return {
      text,
      font: `700 ${size}px "Microsoft YaHei"`,
      fillColor: c.Color.fromCssColorString(color),
      outlineColor: c.Color.BLACK.withAlpha(.8),
      outlineWidth: 3,
      style: c.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: c.VerticalOrigin.BOTTOM,
      pixelOffset: new c.Cartesian2(0, -16),
      showBackground: true,
      backgroundColor: c.Color.fromCssColorString('#161009').withAlpha(.78),
      backgroundPadding: new c.Cartesian2(7, 4),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }
  }

  private applyVisibility() {
    this.mainGroups.forEach((entities, id) => {
      const leaf = this.leafMap.get(id)
      const on = this.enabled.has(id) && (leaf ? this.yearOn(leaf) : true)
      entities.forEach((entity) => { entity.show = on })
    })
    this.swipeGroups.forEach((entities, id) => {
      const leaf = this.leafMap.get(id)
      if (!leaf) return
      const on = leaf.role === 'scene' ? this.yearOn(leaf) : (this.enabled.has(id) && this.yearOn(leaf))
      entities.forEach((entity) => { entity.show = on })
    })
  }

  setEnabled(ids: string[]) {
    this.enabled = new Set(ids)
    this.applyVisibility()
  }

  setLinksVisible(ids: string[]) {
    this.mainLinks.forEach((entities, id) => { entities.forEach((entity) => { entity.show = ids.includes(id) }) })
  }

  /** 编年时间过滤：null=全部年份；仅约束声明了 year 的叶子（北宋足迹） */
  setYearFilter(year: number | null) {
    this.yearFilter = year
    this.applyVisibility()
  }

  private yearOn(leaf: LayerLeaf): boolean {
    if (this.yearFilter === null || !leaf.year) return true
    return leaf.year[0] <= this.yearFilter && this.yearFilter <= leaf.year[1]
  }

  /** 选中反馈：点类要素处放一个呼吸脉冲圈（非点类不显示） */
  setSelected(id: string | null) {
    if (!this.main) return
    const c = this.Cesium
    const leaf = id ? this.leafMap.get(id) : null
    if (!leaf || leaf.type !== 'point') {
      if (this.pulse) this.pulse.show = false
      this.pulseId = null
      return
    }
    const pt = (leaf.coordinates as LngLat[])[0]
    const pos = c.Cartesian3.fromDegrees(pt[0], pt[1], ROLE_HEIGHT[leaf.role] ?? 50)
    if (!this.pulse) {
      this.pulse = this.main.viewer.entities.add({
        dongpoPulse: true,
        position: pos,
        point: {
          pixelSize: new c.CallbackProperty(() => 10 + 22 * ((Date.now() % 1500) / 1500), false),
          color: new c.CallbackProperty(() => c.Color.fromCssColorString('#ffd166').withAlpha(.75 * (1 - (Date.now() % 1500) / 1500)), false),
          outline: false,
        },
      })
    } else {
      this.pulse.position = pos
      this.pulse.show = true
    }
    this.pulseId = id
  }

  setBasemap(id: string) {
    if (this.basemapId === id) return
    this.basemapId = id
    if (this.main) this.applyBasemap(this.main)
    if (this.swipeView) this.applyBasemap(this.swipeView)
  }

  setMode(mode: 'browse' | 'swipe') {
    this.mode = mode
    if (mode === 'swipe') this.syncCamera(true)
  }

  /** 卷帘模式下的相机双向同步：source 视角实时拷贝到另一屏；syncing 标记防止 setView 触发的事件回流造成死循环 */
  private syncCamera(fromMain: boolean) {
    if (this.mode !== 'swipe' || this.syncingCamera) return
    if (!this.main || !this.swipeView) return
    const source = fromMain ? this.main.viewer : this.swipeView.viewer
    const target = fromMain ? this.swipeView.viewer : this.main.viewer
    this.syncingCamera = true
    target.camera.setView({
      destination: source.camera.position,
      orientation: { heading: source.camera.heading, pitch: source.camera.pitch, roll: source.camera.roll },
    })
    this.syncingCamera = false
  }

  private handlePick(click: any) {
    if (!this.main) return
    const picked = this.main.viewer.scene.pick(click.position)
    // 脉冲圈盖在选中点上：命中脉冲时按上次选中的要素返回
    const id = (picked?.id?.dongpoLayerId as string | undefined)
      ?? (picked?.id?.dongpoPulse ? this.pulseId : undefined)
    if (!id) return
    const leaf = this.leafMap.get(id)
    if (leaf) this.onSelect(leaf)
  }

  flyTo(id: string) {
    const leaf = this.leafMap.get(id)
    if (!leaf || !this.main) return
    const c = this.Cesium
    let points: LngLat[] = []
    if (leaf.type === 'polygon') points = (leaf.coordinates as LngLat[][]).flat()
    else points = leaf.coordinates as LngLat[]
    const lngs = points.map((p) => p[0])
    const lats = points.map((p) => p[1])
    const center: LngLat = [(Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2]
    const span = Math.max(Math.max(...lngs) - Math.min(...lngs), Math.max(...lats) - Math.min(...lats))
    const height = Math.max(1600, span * 111000 * 2.4)
    this.main.viewer.camera.flyTo({
      destination: c.Cartesian3.fromDegrees(center[0], center[1], height),
      orientation: { heading: 0, pitch: c.Math.toRadians(-89.5), roll: 0 },
      duration: .9,
    })
  }

  resetView() {
    if (!this.main || !this.config) return
    const c = this.Cesium
    const { center, height, pitch } = this.config.camera
    this.main.viewer.camera.flyTo({
      destination: c.Cartesian3.fromDegrees(center[0], center[1], height),
      orientation: { heading: 0, pitch: c.Math.toRadians(pitch), roll: 0 },
      duration: .9,
    })
  }

  destroy() {
    this.pickHandler?.destroy()
    this.resize?.disconnect()
    this.main?.viewer.destroy()
    this.swipeView?.viewer.destroy()
  }
}
