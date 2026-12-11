type CesiumLike = Record<string, any>

const subdomains = ['0', '1', '2', '3', '4', '5', '6', '7']

type TdtLayer = 'img_w' | 'vec_w' | 'cia_w'

function createProvider(Cesium: CesiumLike, token: string, layer: TdtLayer) {
  return new Cesium.UrlTemplateImageryProvider({
    url: `https://t{s}.tianditu.gov.cn/DataServer?T=${layer}&x={x}&y={y}&l={z}&tk=${encodeURIComponent(token)}`,
    subdomains,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    minimumLevel: 1,
    maximumLevel: 18,
    hasAlphaChannel: layer === 'cia_w',
  })
}

export function createTdtImageProvider(Cesium: CesiumLike, token: string) {
  return createProvider(Cesium, token, 'img_w')
}

export function createTdtVectorProvider(Cesium: CesiumLike, token: string) {
  return createProvider(Cesium, token, 'vec_w')
}

export function createTdtAnnotationProvider(Cesium: CesiumLike, token: string) {
  return createProvider(Cesium, token, 'cia_w')
}