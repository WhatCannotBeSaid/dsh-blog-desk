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
