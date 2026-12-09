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
import { build } from 'esbuild'

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')))

// The browser half is a bundle now; always verify the built artifact.
await build({
  absWorkingDir: root,
  entryPoints: ['client.src.js'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  outfile: 'client.js',
  legalComments: 'none',
  logLevel: 'warning',
})

const source = readFileSync(path.join(root, 'client.js'), 'utf8')

let loaded = null
const nodes = new Map()
const documentStub = {
  documentElement: { style: {} },
  getElementById: (id) => nodes.get(id) || null,
  createElement: () => ({ id: '', textContent: '', style: {}, parentNode: null, remove() {} }),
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
    navigator: { userAgent: 'node', vendor: '', platform: '' },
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
// tagsUsed, categoriesUsed, query, pending, showMore, polishing.
const preset = [
  [{ path: '测试.md', name: '测试', draft: false, modified: 1 }],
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
  [],
  [],
  '',
  null,
  false,
  false,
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
// source text itself (the bundle drops comments, so read the entry file).
const entry = readFileSync(path.join(root, 'client.src.js'), 'utf8')
const regionStart = entry.indexOf('// #region front matter helpers')
const regionEnd = entry.indexOf('// #endregion')
if (regionStart === -1 || regionEnd === -1) throw new Error('front matter helper region missing')
const helperSandbox = {}
vm.createContext(helperSandbox)
vm.runInContext(entry.slice(regionStart, regionEnd), helperSandbox, { filename: 'front-matter-helpers.js' })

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

// Live-view decorations: hiding marks away from the cursor line is the rule
// that makes the editor behave like Obsidian, so pin it down.
if (typeof globalThis.document === 'undefined') {
  globalThis.document = { documentElement: { style: {} }, createElement: () => ({ style: {} }) }
}
const { EditorState } = await import('@codemirror/state')
const { markdown, markdownLanguage } = await import('@codemirror/lang-markdown')
const { collectLiveRanges, stateBlocksFor, parseInline, continuationFor } = await import('../src/markdown-live.js')

function rangesFor(text, active = []) {
  const state = EditorState.create({
    doc: text,
    extensions: [markdown({ base: markdownLanguage })],
  })
  return collectLiveRanges(state, [{ from: 0, to: state.doc.length }], new Set(active))
}

const liveDoc = '# 标题\n\n**加粗** 和 `code` 与 $a^2$\n\n- 一\n\n> 引用\n\n$$x+y$$\n\n```\n$not math$\n```\n\n价格 $5 和 $10\n'
const all = rangesFor(liveDoc)
const finds = (kind, extra = {}) =>
  all.some((item) => item.kind === kind && Object.entries(extra).every(([key, value]) => item[key] === value))

if (!finds('line', { name: 'ATXHeading1' })) throw new Error('heading line style missing')
if (!finds('hide', { from: 0, to: 1 })) throw new Error('heading mark not hidden')
if (!finds('mark', { name: 'StrongEmphasis' })) throw new Error('strong text not styled')
if (!finds('mark', { name: 'InlineCode' })) throw new Error('inline code not styled')
if (!finds('bullet')) throw new Error('list bullet not condensed')
if (!finds('line', { name: 'Blockquote' })) throw new Error('quote line style missing')
if (!finds('math', { display: true, text: 'x+y' })) throw new Error('display math not captured')
if (!finds('math', { display: false, text: 'a^2' })) throw new Error('inline math not captured')
if (all.some((item) => item.kind === 'math' && item.text.includes('not math'))) {
  throw new Error('math scanned inside a code fence')
}
if (all.some((item) => item.kind === 'math' && item.text.includes('5'))) {
  throw new Error('currency read as a formula')
}

// Tables and code fences render as single blocks, and only while the caret is
// outside them.
const blockDoc =
  '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```python\nx = 18\nx = 20\n```\n'
const blockExtensions = [markdown({ base: markdownLanguage })]
const blockState = EditorState.create({
  doc: blockDoc,
  selection: { anchor: blockDoc.length },
  extensions: blockExtensions,
})
const blocks = stateBlocksFor(blockState)
const table = blocks.find((block) => block.kind === 'table')
if (!table) throw new Error('table block missing')
eq('table rows', table.rows, [['a', 'b'], ['1', '2']])
const code = blocks.find((block) => block.kind === 'code')
if (!code) throw new Error('code block missing')
eq('code language', code.lang, 'python')
eq('code text', code.text, 'x = 18\nx = 20')
const insideBlock = EditorState.create({
  doc: blockDoc,
  selection: { anchor: 5 },
  extensions: blockExtensions,
})
const insideBlocks = stateBlocksFor(insideBlock)
eq('selection reveals the table source', insideBlocks.some((block) => block.kind === 'table'), false)
eq('other blocks still render', insideBlocks.some((block) => block.kind === 'code'), true)

// Table cells carry inline Markdown too; the widget builds nodes from tokens.
eq(
  'cell tokens',
  parseInline('**粗** 与 `code`').map((token) => token.type),
  ['strong', 'text', 'code'],
)
eq('plain cell', parseInline('普通'), [{ type: 'text', text: '普通' }])
eq('unsafe cell link', parseInline('[x](javascript:alert(1))')[0].href, '#')
eq('safe cell link', parseInline('[x](https://a.b)')[0].href, 'https://a.b')

// Enter keeps a list or quote going, and an empty item ends it.
eq('bullet continues', continuationFor('  - 一', 5), { insert: '\n  - ' })
eq('ordered increments', continuationFor('1. 一', 4), { insert: '\n2. ' })
eq('quote continues', continuationFor('> 引用', 3), { insert: '\n> ' })
eq('empty item ends the list', continuationFor('- ', 2), { replace: '' })
eq('plain line untouched', continuationFor('正文', 1), null)

const onCursor = rangesFor(liveDoc, [1])
if (onCursor.some((item) => item.kind === 'hide' && item.from === 0)) {
  throw new Error('cursor line still hid its own mark')
}
if (!onCursor.some((item) => item.kind === 'hide' && item.to === 8)) {
  throw new Error('other lines stopped rendering')
}
console.log('live decorations OK')
