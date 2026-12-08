/** Build the browser bundle: CodeMirror + the plugin UI into client.js. */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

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
console.log('client.js built')
