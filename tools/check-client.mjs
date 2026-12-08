/**
 * Verification gate for `client.js` (project rule: `node --check` is not enough).
 *
 * Loads the browser half through a stub `window.__ModuleLoader__` and calls the
 * factory with a stub React, then asserts the plugin form the Client expects:
 * `inject` names and an `apply` function.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')))
const source = readFileSync(path.join(root, 'client.js'), 'utf8')

let loaded = null
const nodes = new Map()
const documentStub = {
  getElementById: (id) => nodes.get(id) || null,
  createElement: () => ({ id: '', textContent: '', parentNode: null, remove() {} }),
  head: {
    appendChild(node) {
      if (node && node.id) nodes.set(node.id, node)
    },
  },
}
vm.runInNewContext(
  source,
  {
    window: {
      __ModuleLoader__: {
        load(definition) {
          loaded = definition
        },
      },
    },
    console,
    document: documentStub,
  },
  { filename: 'client.js' },
)

if (!loaded) throw new Error('client.js did not call window.__ModuleLoader__.load')
if (loaded.id !== 'dsh-blog-desk') throw new Error(`unexpected module id: ${loaded.id}`)

const React = {
  createElement: () => null,
  useState: () => [undefined, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useCallback: (fn) => fn,
}
const plugin = loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected module: ${name}`)
})

if (!plugin || typeof plugin.apply !== 'function') throw new Error('factory did not return apply()')
if (!Array.isArray(plugin.inject) || !plugin.inject.includes('slots')) {
  throw new Error('factory did not return inject with slots')
}

console.log(`client.js OK: id=${loaded.id} inject=${plugin.inject.join(',')} apply=${typeof plugin.apply}`)

// Render smoke test: mount the page once with a loaded list, so a render-time
// reference error fails here instead of blanking the Host's main area.
const registered = {}
const fakeCtx = {
  slots: {
    inject: (_key, factory) => factory(),
    register: (meta, component) => {
      registered[meta.name] = component
      return () => {}
    },
  },
  get: () => undefined,
  effect: () => () => {},
}

// Hook values in call order: posts, root, current, content, dirty, busy,
// status, newName, publishing, publishResult, tagText, view, nameText,
// hovering, pinned, listOpen, modelRoutes, modelKeyValue, siteTitle, rootEdit,
// previewHtml.
const preset = [
  ['测试.md'],
  'C:\\Blog\\src\\content\\posts',
  '测试.md',
  '---\ntitle: 测试\npublished: 2026-12-07\ncategory: 测试\n---\n\n# 测试\n',
  false,
  false,
  { tone: '', text: '' },
  '',
  false,
  null,
  '',
  'live',
  '测试',
  false,
  false,
  true,
  null,
  '',
  '不系舟',
  null,
  '',
]
let presetIndex = 0
let created = 0
const renderReact = {
  createElement(type, props, ...children) {
    created += 1
    return typeof type === 'function' ? type(props, children) : null
  },
  useState() {
    const value = preset[presetIndex]
    presetIndex += 1
    return [value, () => {}]
  },
  useRef(initial) {
    return { current: initial === undefined ? null : initial }
  },
  useEffect() {},
  useCallback(fn) {
    return fn
  },
}

const renderPlugin = loaded.factory((name) => {
  if (name === 'react') return renderReact
  throw new Error(`unexpected module: ${name}`)
})
renderPlugin.apply(fakeCtx)
if (typeof registered.main !== 'function') throw new Error('main slot was not registered')
registered.main()
if (created < 5) throw new Error(`page rendered too little (${created} elements)`)

// The source view has its own render branch; mount it too.
preset[11] = 'source'
presetIndex = 0
registered.main()

// The pinned metadata panel is the other branch of the same header.
preset[11] = 'live'
preset[14] = true
presetIndex = 0
registered.main()

// The model picker renders only with a route list.
preset[16] = {
  default: { provider: 'p', model: 'm' },
  routes: [{ provider: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }],
}
preset[17] = 'p\u0001m'
presetIndex = 0
registered.main()

// A post without front matter still shows the panel: filling stays the one
// entry point, with no separate hint row.
preset[3] = '# 只有正文\n'
preset[14] = true
presetIndex = 0
registered.main()
console.log('page render OK')

// The form's front matter helpers are pure functions; exercise the shipped
// source text itself instead of a copy.
const regionStart = source.indexOf('// #region front matter helpers')
const regionEnd = source.indexOf('// #endregion')
if (regionStart === -1 || regionEnd === -1) throw new Error('front matter helper region missing')
const helperSandbox = {}
vm.createContext(helperSandbox)
vm.runInContext(source.slice(regionStart, regionEnd), helperSandbox, { filename: 'front-matter-helpers.js' })

const { bdSplit, bdScalar, bdList, bdBool, bdWriteField, bdJoin, splitTags } = helperSandbox
if (typeof bdWriteField !== 'function') throw new Error('helper extraction failed')

function eq(label, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const doc = [
  '---',
  'title: 手写标题',
  'draft: true',
  'lang: zh',
  'tags:',
  '  - "Python"',
  '  - 学习笔记',
  'published: 2026-10-22',
  '---',
  '',
  '# 正文',
  '',
  '段落。',
  '',
].join('\n')

const split = bdSplit(doc)
eq('split front', split.front !== null, true)
eq('scalar title', bdScalar(split.front, 'title'), '手写标题')
eq('scalar published', bdScalar(split.front, 'published'), '2026-10-22')
eq('list tags', bdList(split.front, 'tags'), ['Python', '学习笔记'])
eq('bool draft', bdBool(split.front, 'draft'), true)
eq('tag text', splitTags('a, b，c、d'), ['a', 'b', 'c', 'd'])

const retitled = bdWriteField(doc, 'title', 'title: "新标题"')
if (!retitled.includes('title: "新标题"')) throw new Error('title was not replaced')
if (!retitled.includes('draft: true') || !retitled.includes('lang: zh')) throw new Error('neighbour fields lost')
if (!retitled.includes('段落。')) throw new Error('body lost')

const tagged = bdWriteField(doc, 'tags', 'tags:\n  - "A"\n  - "B"')
if (tagged.includes('"Python"')) throw new Error('old tags kept')
eq('new tags', bdList(bdSplit(tagged).front, 'tags'), ['A', 'B'])
if (!tagged.includes('published: 2026-10-22')) throw new Error('field after tags lost')

const appended = bdWriteField('---\ndraft: true\n---\n\n正文', 'title', 'title: "x"')
eq('append keeps existing lines', appended.startsWith('---\ndraft: true\ntitle: "x"\n---'), true)
eq(
  'no front matter gains one',
  bdWriteField('只有正文', 'title', 'title: "x"'),
  '---\ntitle: "x"\n---\n\n只有正文',
)

// The form view hides the front matter behind a rebuild; the body must survive.
const roundTrip = bdSplit(doc)
eq('round trip', bdJoin(roundTrip.front, roundTrip.body, roundTrip.bom), doc)
const bomDoc = `\uFEFF${doc}`
const bomSplit = bdSplit(bomDoc)
eq('bom round trip', bdJoin(bomSplit.front, bomSplit.body, bomSplit.bom), bomDoc)
const bodyEdit = bdJoin(split.front, '新正文\n', '')
if (!bodyEdit.startsWith('---\ntitle: 手写标题') || !bodyEdit.endsWith('---\n新正文\n')) {
  throw new Error('body edit did not keep the front matter')
}

console.log('front matter helpers OK')

// The live preview renders a deliberately small Markdown subset; the checks
// that matter are escaping and the math placeholders the typesetter reads.
const mdStart = source.indexOf('// #region markdown renderer')
const mdEnd = source.indexOf('// #endregion', mdStart)
vm.runInContext(source.slice(mdStart, mdEnd), helperSandbox, { filename: 'markdown-renderer.js' })
const { renderMarkdown } = helperSandbox
const html = renderMarkdown(
  '# 标题\n\n**粗** 和 `a<b`\n\n<script>x</script>\n\n[a](javascript:alert(1))\n\n$x^2$\n\n$$\na+b\n$$\n',
)
if (!html.includes('<h1>标题</h1>')) throw new Error('heading missing')
if (!html.includes('<strong>粗</strong>')) throw new Error('strong missing')
if (!html.includes('&lt;script&gt;')) throw new Error('raw html not escaped')
if (html.includes('javascript:')) throw new Error('dangerous link kept')
if (!html.includes('data-tex="x^2"')) throw new Error('inline math placeholder missing')
if (!html.includes('data-tex="a+b"')) throw new Error('block math placeholder missing')
const listHtml = renderMarkdown('- 一\n- 二\n\n1. 甲\n2. 乙')
if (!listHtml.includes('<ul><li>一</li><li>二</li></ul>')) throw new Error('bullet list broken')
if (!listHtml.includes('<ol><li>甲</li><li>乙</li></ol>')) throw new Error('ordered list broken')
console.log('markdown renderer OK')
