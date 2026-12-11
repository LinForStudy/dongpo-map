// 校验运行时模板：1) 模板可编译 2) 模板引用的标识符都已暴露（根模板对 setup return，组件模板对 props/methods）
// 背景：tsc 不检查模板字符串，"模板里用了但没暴露"只会运行时报错（见 low-altitude-gis-showcase 同款脚本）
const fs = require('fs')
const path = require('path')
const { compile } = require('@vue/compiler-dom')

let failed = false

function extractCtx(tpl) {
  const code = compile(tpl, { mode: 'function', prefixIdentifiers: true }).code
  const used = new Set()
  for (const m of code.matchAll(/_ctx\.([A-Za-z_$][\w$]*)/g)) used.add(m[1])
  return used
}

function report(name, used, exposed) {
  const missing = [...used].filter((k) => !exposed.has(k)).sort()
  console.log(`[${name}] 模板引用 ${used.size} 个标识符，已暴露 ${exposed.size} 个`)
  if (missing.length) {
    failed = true
    console.log(`  MISSING: ${missing.join(', ')}`)
  } else {
    console.log('  SCOPE_OK')
  }
}

// 1) 根模板 vs setup return
const mainSrc = fs.readFileSync(path.join(__dirname, 'src/main.ts'), 'utf8')
const anchor = mainSrc.indexOf('<div class="system-shell">')
const tplStart = mainSrc.lastIndexOf('template: `', anchor) + 'template: `'.length
const tplEnd = mainSrc.indexOf("}).mount('#app')")
const rootTpl = mainSrc.slice(tplStart, tplEnd).replace(/`,\s*$/, '')
const retStart = mainSrc.lastIndexOf('return {')
const retBody = mainSrc.slice(retStart, mainSrc.indexOf('  template: `'))
const exposed = new Set()
for (const m of retBody.matchAll(/([A-Za-z_$][\w$]*)\s*(?=,|\s*$)/gm)) exposed.add(m[1])
exposed.delete('return')
report('main.ts(root)', extractCtx(rootTpl), exposed)

// 2) 组件模板 vs 自身 props/methods/computed
const compDir = path.join(__dirname, 'src/components')
for (const file of fs.readdirSync(compDir).filter((f) => f.endsWith('.ts'))) {
  const src = fs.readFileSync(path.join(compDir, file), 'utf8')
  const m = src.match(/template: `([\s\S]*?)`,\s*\}/)
  if (!m) { console.log(`[${file}] 未找到模板，跳过`); continue }
  const declared = new Set(['$emit'])
  for (const pm of src.matchAll(/\n {4}(\w+)(?:\([^)]*\))?\s*:?\s*[^{]*\{/g)) declared.add(pm[1]) // props / methods / computed（含带参方法）
  for (const pm of src.matchAll(/return \{([^}]*)\}/g)) {
    for (const k of pm[1].matchAll(/([A-Za-z_$][\w$]*)/g)) declared.add(k[1]) // data() / setup return 的内联字段
  }
  report(file, extractCtx(m[1]), declared)
}

process.exit(failed ? 1 : 0)
