import { computed, createApp, onBeforeUnmount, onMounted, ref } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import './style.css'
import { DongpoWorkbench } from './dongpo-workbench'
import type { FeatureCard, LayerLeaf, LayerRole, LinkItem, DongpoConfig } from './types'

const tdtToken = import.meta.env.VITE_TDT_TOKEN as string | undefined
;(window as any).CESIUM_BASE_URL = import.meta.env.BASE_URL + 'cesium-1108'

const ROLE_META: Record<LayerRole, { tag: string; tone: FeatureCard['tone'] }> = {
  status: { tag: '湖面示意', tone: 'info' },
  scene: { tag: '今夜场景', tone: 'warn' },
  footprint: { tag: '东坡足迹', tone: 'info' },
  park: { tag: '公园实景', tone: 'success' },
}

const SWIPE_DEFAULT = 52

createApp({
  setup() {
    const config = ref<DongpoConfig | null>(null)
    const mode = ref<'browse' | 'swipe'>('browse')
    const swipe = ref(SWIPE_DEFAULT)
    const basemap = ref('img')
    const selected = ref<FeatureCard | null>(null)
    const linkItems = ref<LinkItem[]>([])
    const statusText = ref('正在加载配置与三维引擎…')
    const treeRef = ref<any>(null)
    const mainHost = ref<HTMLElement | null>(null)
    const swipeHost = ref<HTMLElement | null>(null)
    const mapCardHost = ref<HTMLElement | null>(null)
    let workbench: DongpoWorkbench | null = null
    const enabledIds = ref<string[]>([])
    const layersOpen = ref(false)
    const introOn = ref(true)
    const timelineYear = ref<number | null>(null)
    setTimeout(() => { introOn.value = false }, 2300)

    const allLeaves = computed<LayerLeaf[]>(() =>
      config.value ? config.value.layerTree.flatMap((group) => group.children) : [])

    const treeData = computed(() => {
      if (!config.value) return []
      return config.value.layerTree.map((group) => ({
        id: group.id,
        label: group.label,
        hint: group.hint,
        children: group.children.map((leaf) => ({
          ...leaf,
          disabled: mode.value === 'swipe' && leaf.role === 'scene',
        })),
      }))
    })
    const treeProps = { children: 'children', label: 'label', disabled: 'disabled' }
    const defaultCheckedKeys = computed(() =>
      allLeaves.value.filter((leaf) => leaf.defaultEnabled).map((leaf) => leaf.id))

    /** 地图浮层图例只保留今夜场景与湖面（完整图例在左侧目录） */
    const legendItems = computed(() =>
      allLeaves.value
        .filter((leaf) => leaf.role === 'scene' || leaf.role === 'status')
        .map((leaf) => ({ id: leaf.id, label: leaf.label, color: leaf.color })))

    const isSceneLeaf = (leaf: LayerLeaf) => leaf.role === 'scene'
    const isEnabled = (leaf: LayerLeaf) =>
      (mode.value === 'swipe' && isSceneLeaf(leaf)) || enabledIds.value.includes(leaf.id)

    function leafById(id: string): LayerLeaf | undefined {
      return allLeaves.value.find((leaf) => leaf.id === id)
    }

    /** 千年对望：两侧图层同时打开才点亮；编年过滤同步作用（id 公式须与 workbench buildLinks 一致） */
    function recomputeLinks() {
      const links = config.value?.links ?? []
      const items: LinkItem[] = []
      const ids: string[] = []
      const yearOn = (leaf: LayerLeaf) =>
        timelineYear.value === null || !leaf.year ||
        (leaf.year[0] <= timelineYear.value && timelineYear.value <= leaf.year[1])
      links.forEach((link) => {
        const from = leafById(link.from)
        const to = leafById(link.to)
        if (!from || !to) return
        if (!isEnabled(from) || !isEnabled(to) || !yearOn(from) || !yearOn(to)) return
        items.push({ fromLabel: from.label, toLabel: to.label, note: link.note ?? '' })
        ids.push(link.from + '->' + link.to)
      })
      linkItems.value = items
      workbench?.setLinksVisible(ids)
    }

    function selectLeaf(leaf: LayerLeaf) {
      const meta = ROLE_META[leaf.role]
      selected.value = { label: leaf.label, tag: meta.tag, tone: meta.tone, rows: leaf.props, image: leaf.image }
      workbench?.setSelected(leaf.type === 'point' ? leaf.id : null)
    }

    function closeCard() {
      selected.value = null
      workbench?.setSelected(null)
    }

    const timelineData = computed(() => config.value?.timeline ?? null)
    const timelineNote = computed(() => {
      const tl = timelineData.value
      if (!tl) return ''
      if (timelineYear.value === null) return tl.allNote
      const hit = tl.years.find((item) => item.year === timelineYear.value)
      return hit ? hit.reign + '，' + hit.note : ''
    })

    function setTimelineYear(year: number | null) {
      timelineYear.value = year
      workbench?.setYearFilter(year)
      recomputeLinks()
    }

    const poemOf = (card: FeatureCard | null) => card?.rows.find((row) => row[0] === '诗词')
    const srcOf = (card: FeatureCard | null) => card?.rows.find((row) => row[0] === '出处')
    const dlRows = (card: FeatureCard | null) => {
      if (!card) return []
      const poem = !!poemOf(card)
      return card.rows.filter((row) => !(poem && (row[0] === '诗词' || row[0] === '出处')))
    }

    function onCheck() {
      const keys = (treeRef.value?.getCheckedKeys(true) ?? []) as string[]
      enabledIds.value = keys
      workbench?.setEnabled(keys)
      recomputeLinks()
    }

    function onNodeClick(data: any) {
      if (data.children) return
      const leaf = leafById(data.id)
      if (!leaf) return
      selectLeaf(leaf)
      layersOpen.value = false
      workbench?.flyTo(leaf.id)
    }

    function setMode(next: 'browse' | 'swipe') {
      if (mode.value === next) return
      if (mode.value === 'swipe' && next === 'browse') swipe.value = SWIPE_DEFAULT
      mode.value = next
      workbench?.setMode(next)
      recomputeLinks()
    }

    /** 卷帘按钮 = 开关：激活时再点即关闭并复位分割线 */
    function toggleSwipe() {
      setMode(mode.value === 'swipe' ? 'browse' : 'swipe')
    }

    /** 卷帘拖拽：参考 mapbox-gl-compare —— 按住分割线后挂文档级 pointer 监听，实时钳制位置 */
    function onSwipeDragStart(event: PointerEvent) {
      event.preventDefault()
      const host = mapCardHost.value
      if (!host) return
      const rect = host.getBoundingClientRect()
      const moveTo = (e: PointerEvent) => {
        const percent = ((e.clientX - rect.left) / rect.width) * 100
        swipe.value = Math.min(92, Math.max(8, percent))
      }
      const stop = () => {
        document.removeEventListener('pointermove', moveTo)
        document.removeEventListener('pointerup', stop)
        document.body.classList.remove('swipe-dragging')
      }
      document.addEventListener('pointermove', moveTo)
      document.addEventListener('pointerup', stop)
      document.body.classList.add('swipe-dragging')
      moveTo(event)
    }

    function onBasemap(id: string | number | boolean | undefined) {
      const next = String(id)
      if (basemap.value === next) return
      basemap.value = next
      workbench?.setBasemap(next)
    }

    function resetView() {
      workbench?.resetView()
    }

    onMounted(async () => {
      const url = import.meta.env.BASE_URL + 'config/dongpo-scenes.json'
      try {
        config.value = await fetch(url).then((res) => res.json()) as DongpoConfig
      } catch (error) {
        statusText.value = `场景配置加载失败：${error instanceof Error ? error.message : String(error)}`
        return
      }
      if (!tdtToken) {
        statusText.value = '未配置天地图 token：复制 .env.example 为 .env.local 并填入 VITE_TDT_TOKEN'
        return
      }
      if (!mainHost.value || !swipeHost.value) return
      workbench = new DongpoWorkbench(mainHost.value, swipeHost.value, tdtToken, selectLeaf, (text) => { statusText.value = text })
      await workbench.loadConfig(config.value)
      enabledIds.value = allLeaves.value.filter((leaf) => leaf.defaultEnabled).map((leaf) => leaf.id)
      recomputeLinks()
    })

    onBeforeUnmount(() => {
      workbench?.destroy()
      workbench = null
    })

    return {
      config, mode, swipe, basemap, selected, linkItems, statusText, layersOpen, introOn,
      timelineData, timelineYear, timelineNote, setTimelineYear, closeCard,
      treeRef, mainHost, swipeHost, mapCardHost, treeData, treeProps, defaultCheckedKeys, legendItems,
      onCheck, onNodeClick, setMode, toggleSwipe, onBasemap, resetView, onSwipeDragStart, poemOf, srcOf, dlRows,
    }
  },
  template: `
  <div class="system-shell">
    <header class="system-bar">
      <div class="brand">
        <i>坡</i>
        <div>
          <strong>从此东坡 · 黄州千年一张图</strong>
          <small>{{ config ? config.meta.title : '加载中…' }}</small>
        </div>
      </div>
      <div class="system-bar-spacer"></div>
      <div class="system-meta"><b>黄州 · 1080—1084</b></div>
    </header>

    <div class="workbench">
      <aside class="left-panel" :class="{ open: layersOpen }">
        <section>
          <div class="swipe-note" v-if="mode === 'swipe'">卷帘模式下，右屏固定叠加全部夜游场景，左侧图层树中的场景暂时不可改。</div>
          <el-tree
            ref="treeRef"
            class="layer-tree"
            :data="treeData"
            :props="treeProps"
            node-key="id"
            show-checkbox
            default-expand-all
            :default-checked-keys="defaultCheckedKeys"
            @check="onCheck"
            @node-click="onNodeClick">
            <template #default="{ data }">
              <span class="tree-node">
                <i v-if="data.color" class="tree-dot" :style="{ background: data.color }"></i>
                <b v-if="data.children" class="tree-group-label">{{ data.label }}</b>
                <span v-else>{{ data.label }}</span>
                <em v-if="data.hint" class="tree-hint">{{ data.hint }}</em>
              </span>
            </template>
          </el-tree>
        </section>
        <section>
          <div class="map-legend" style="position:static;max-width:none;border:none;background:transparent;padding:0;backdrop-filter:none">
            <span v-for="item in legendItems" :key="item.id"><i :style="{ background: item.color }"></i>{{ item.label }}</span>
          </div>
        </section>
      </aside>

      <main class="map-card" ref="mapCardHost">
        <div class="viewer-host" ref="mainHost"></div>
        <div class="viewer-host swipe-top" ref="swipeHost" v-show="mode === 'swipe'"
          :style="{ clipPath: 'inset(0 0 0 ' + swipe + '%)', webkitClipPath: 'inset(0 0 0 ' + swipe + '%)' }"></div>
        <div class="swipe-divider" v-show="mode === 'swipe'" :style="{ left: swipe + '%' }"
          title="左右拖动，对比今日影像与夜游场景" @pointerdown="onSwipeDragStart"></div>
        <span class="swipe-tag l" v-show="mode === 'swipe'">今日黄冈</span>
        <span class="swipe-tag r" v-show="mode === 'swipe'">夜游叠加</span>
        <div class="status-meta">{{ config ? config.meta.coordinateSystem : '' }} · 位置示意</div>
        <button class="layers-fab" :class="{ on: layersOpen }" title="图层目录" @click="layersOpen = !layersOpen">
          <i class="tb-ico stack"></i>图层
        </button>
        <div class="timeline-bar" v-if="timelineData">
          <div class="tl-row">
            <button class="tl-btn" :class="{ active: timelineYear === null }" @click="setTimelineYear(null)">全部</button>
            <button v-for="item in timelineData.years" :key="item.year" class="tl-btn"
              :class="{ active: timelineYear === item.year }" @click="setTimelineYear(item.year)">
              <b>{{ item.year }}</b><em>{{ item.reign }}</em>
            </button>
          </div>
          <p class="tl-note">{{ timelineNote }}</p>
        </div>
        <div class="map-toolbar">
          <div class="tb-group">
            <button v-for="item in (config ? config.basemaps : [])" :key="item.id"
              :title="'切换为' + item.label" :class="{ active: basemap === item.id }"
              @click="onBasemap(item.id)">
              <i :class="['tb-ico', 'bm', item.id === 'img' ? 'bm-img' : 'bm-vec']"></i>{{ item.label }}</button>
          </div>
          <i class="tb-sep"></i>
          <div class="tb-group">
            <button title="按左侧图层目录叠加显示数据" :class="{ active: mode === 'browse' }" @click="setMode('browse')">
              <i class="tb-ico stack"></i>图层叠加</button>
            <button :title="mode === 'swipe' ? '关闭卷帘，恢复整屏显示' : '开启卷帘，左右拖动对比今日与夜游'"
              :class="{ active: mode === 'swipe' }" @click="toggleSwipe">
              <i class="tb-ico swipe"></i>卷帘对比</button>
          </div>
          <i class="tb-sep"></i>
          <div class="tb-group">
            <button title="回到初始视角" @click="resetView"><i class="tb-ico home"></i>复位视角</button>
          </div>
        </div>
      </main>

      <aside class="right-panel" :class="{ open: !!selected }">
        <section class="panel-title">
          <span>要素属性</span>
          <h2>{{ selected ? selected.label : '点击地图上的要素查看诗词卡' }}</h2>
          <button class="sheet-close" title="收起" @click="closeCard">✕</button>
        </section>
        <section v-if="selected">
          <div class="rule-card" :class="selected.tone">
            <b>{{ selected.label }}</b>
            <span>{{ selected.tag }}</span>
            <img v-if="selected.image" class="card-photo" :src="selected.image" :alt="selected.label">
            <div v-if="poemOf(selected)" class="poem-panel">
              <p class="poem-text">{{ poemOf(selected)[1] }}</p>
              <p v-if="srcOf(selected)" class="poem-src">{{ srcOf(selected)[1] }}</p>
              <span class="poem-seal">东坡</span>
            </div>
            <dl>
              <div v-for="row in dlRows(selected)" :key="row[0]">
                <dt>{{ row[0] }}</dt><dd>{{ row[1] }}</dd>
              </div>
            </dl>
          </div>
        </section>
        <section v-else>
          <div class="rule-card info">
            <b>什么是「从此东坡」</b>
            <span>导读</span>
            <p>黄冈遗爱湖的全国首个东坡文化沉浸式夜游：4公里游船环线，40分钟八大场景，一景一诗词、一月一时空，看苏轼从才子、东坡居士到坡仙的三次蜕变。本页是它的地图版。</p>
          </div>
        </section>

        <section>
          <div class="panel-title"><span>千年对望</span></div>
          <ul class="conflict-list" style="padding:0;margin:10px 0 0">
            <li v-for="item in linkItems" :key="item.fromLabel + item.toLabel" class="ok">
              <i>⇢</i>
              <span>{{ item.fromLabel }} ⇠⇢ {{ item.toLabel }}<em style="display:block;opacity:.75;font-size:12px;font-style:normal;margin-top:2px">{{ item.note }}</em></span>
            </li>
            <li class="empty" v-if="!linkItems.length">
              <i>·</i><span>同时勾选今夜场景与北宋足迹，这里会出现跨越千年的连线</span>
            </li>
          </ul>
        </section>
      </aside>
    </div>

    <transition name="veil">
      <div class="intro-veil" v-if="introOn">
        <i class="veil-seal">坡</i>
        <div class="veil-title">从此东坡</div>
        <small class="veil-sub">黄州千年一张图 · 元丰三年以来</small>
      </div>
    </transition>
  </div>
  `,
}).use(ElementPlus, { locale: zhCn }).mount('#app')
