/**
 * dsh-blog-desk — Host half.
 *
 * Serves three same-origin routes under `/blog-desk` for the writing page:
 * list, read and write of Markdown posts under `<repoRoot>/src/content/posts`.
 *
 * Every path from the browser is resolved against that directory and rejected
 * unless the result stays inside it. The browser never gets to name a file
 * outside the posts tree, and only `.md` files are visible or writable.
 */
import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import path from 'node:path'

export const name = 'blog-desk'
export const inject = ['webServer']

/** Where the blog checkout lives when the patch says nothing. */
const DEFAULT_REPO_ROOT = 'C:\\Blog'
/** Posts live here; the value is fixed by the Astro theme, not by config. */
const POSTS_SUBPATH = ['src', 'content', 'posts']
/** Same cap for one request body and for one saved file. */
const MAX_BODY_BYTES = 4 * 1024 * 1024
/** One command may run this long before it is killed. */
const STAGE_TIMEOUT_MS = 5 * 60 * 1000
/** How much command output is kept; the tail is what carries the error. */
const MAX_OUTPUT_BYTES = 256 * 1024

export function apply(ctx, config) {
  const webServer = ctx.get('webServer')
  // A non-web profile has no server; the loader entry still counts as activated.
  if (!webServer) return

  const repoRoot = path.resolve(String((config && config.repoRoot) || DEFAULT_REPO_ROOT))
  const postsRoot = path.join(repoRoot, ...POSTS_SUBPATH)

  let present = null
  try {
    present = statSync(postsRoot)
  } catch {
    present = null
  }
  if (!present || !present.isDirectory()) {
    throw new Error(
      `blog-desk：文章目录不存在：${postsRoot}。请在 cordis.patch.yml 的 config.repoRoot 写正确的博客仓库根。`,
    )
  }

  // One publish at a time: two runs would interleave git add/commit/push in
  // the same worktree.
  let publishing = false
  const publishOnce = async (req) => {
    if (publishing) throw httpError(409, '已有发布在进行')
    publishing = true
    try {
      return await handlePublish(req, repoRoot)
    } finally {
      publishing = false
    }
  }

  const routes = [
    {
      kind: 'exact',
      path: '/blog-desk/posts',
      handler: (req, res) => run(res, () => listPosts(postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/file',
      handler: (req, res) => run(res, () => handleFile(req, postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/publish',
      handler: (req, res) => run(res, () => publishOnce(req)),
    },
  ]
  const disposers = routes.map((route) => webServer.register(route))
  ctx.effect(() => () => {
    for (const dispose of disposers) dispose()
  }, 'blog-desk: routes')
}

/** One request handler body: JSON out, a status and reason on failure. */
function run(res, handle) {
  handle().then(
    (value) => sendJson(res, 200, value),
    (error) => {
      const status = error && error.status ? error.status : 500
      if (status === 500) console.error('[blog-desk]', error)
      sendJson(res, status, { error: error && error.message ? error.message : String(error) })
    },
  )
}

async function handleFile(req, postsRoot) {
  const method = String(req.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') {
    const url = new URL(String(req.url || ''), 'http://127.0.0.1')
    return readPost(postsRoot, url.searchParams.get('path'))
  }
  if (method !== 'POST') throw httpError(405, '不支持的方法')
  assertSameOrigin(req)
  assertJson(req)

  let payload
  try {
    payload = JSON.parse(await readBody(req))
  } catch (error) {
    if (error && error.status) throw error
    throw httpError(400, '请求体必须是 JSON')
  }
  if (!payload || typeof payload !== 'object') throw httpError(400, '请求体必须是 JSON 对象')
  if (typeof payload.content !== 'string') throw httpError(400, '缺少 content')
  return writePost(postsRoot, payload.path, payload.content, payload.create === true)
}

/**
 * Validate, then publish. The order is the point: `check-posts` must pass
 * before `publish-post` runs, and a failure returns the command's own output
 * instead of a summary of it. `checkOnly` runs only the check.
 */
async function handlePublish(req, repoRoot) {
  const method = String(req.method || 'GET').toUpperCase()
  if (method !== 'POST') throw httpError(405, '不支持的方法')
  assertSameOrigin(req)
  assertJson(req)

  const raw = (await readBody(req)).trim()
  let payload = {}
  if (raw) {
    try {
      payload = JSON.parse(raw)
    } catch {
      throw httpError(400, '请求体必须是 JSON')
    }
  }
  if (!payload || typeof payload !== 'object') throw httpError(400, '请求体必须是 JSON 对象')

  const check = await runScript(repoRoot, 'check-posts')
  if (!check.ok) return { ok: false, stage: 'check', output: check.output, urls: [] }
  if (payload.checkOnly === true) return { ok: true, stage: 'check', output: check.output, urls: [] }

  const publish = await runScript(repoRoot, 'publish-post')
  return { ok: publish.ok, stage: 'publish', output: publish.output, urls: extractUrls(publish.output) }
}

/**
 * Run one fixed package script in the blog repository.
 *
 * `2>&1` goes through the shell so stderr and stdout share one stream and keep
 * their order; the panel shows that stream verbatim on failure.
 */
function runScript(repoRoot, script) {
  return new Promise((resolve) => {
    const child = spawn(`pnpm run ${script} 2>&1`, { cwd: repoRoot, shell: true, windowsHide: true })
    const decoder = new StringDecoder('utf8')
    let output = ''
    let size = 0
    let done = false
    let timedOut = false
    let timer = null

    const settle = (ok) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok, output: stripAnsi(output) })
    }

    // A timeout kills the whole process tree, then waits for `close` so the
    // repository is not still busy when the route answers.
    timer = setTimeout(() => {
      timedOut = true
      killTree(child)
      setTimeout(() => settle(false), 10000)
    }, STAGE_TIMEOUT_MS)

    child.stdout.on('data', (chunk) => {
      if (size >= MAX_OUTPUT_BYTES) return
      size += chunk.length
      output += decoder.write(chunk)
      if (size >= MAX_OUTPUT_BYTES) output += '\n[blog-desk] 输出过长，已截断'
    })
    child.on('error', (error) => {
      output += `\n[blog-desk] 启动失败：${error.message}`
      settle(false)
    })
    child.on('close', (code) => {
      output += decoder.end()
      if (timedOut) output += `\n[blog-desk] ${script} 超过 ${STAGE_TIMEOUT_MS / 60000} 分钟，已中止`
      settle(!timedOut && code === 0)
    })
  })
}

/** `shell: true` makes the child cmd.exe; killing only it leaves pnpm alive. */
function killTree(child) {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    return
  }
  child.kill()
}

/** The online addresses the publish script prints, one per published post. */
function extractUrls(output) {
  const matches = output.match(/https?:\/\/[^\s"'<>）)]+\/posts\/[^\s"'<>）)]*/g) || []
  return [...new Set(matches)]
}

function stripAnsi(text) {
  return text.replace(/\u001B\[[0-9;]*m/g, '')
}

async function listPosts(postsRoot) {
  const posts = (await walk(postsRoot)).map((abs) => toRelative(postsRoot, abs))
  posts.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  return { root: postsRoot, posts }
}

async function walk(dir) {
  const out = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(abs)))
    else if (/\.md$/i.test(entry.name)) out.push(abs)
  }
  return out
}

async function readPost(postsRoot, rel) {
  const abs = resolvePost(postsRoot, rel)
  let content
  try {
    content = await fs.readFile(abs, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw httpError(404, `文件不存在：${rel}`)
    throw error
  }
  return { path: toRelative(postsRoot, abs), content }
}

async function writePost(postsRoot, rel, content, createOnly) {
  const abs = resolvePost(postsRoot, rel)
  if (Buffer.byteLength(content) > MAX_BODY_BYTES) throw httpError(413, '内容超过 4 MiB')
  if (createOnly) {
    let exists = true
    try {
      await fs.access(abs)
    } catch {
      exists = false
    }
    if (exists) throw httpError(409, `文件已存在：${rel}`)
  }
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, content, 'utf8')
  const info = await fs.stat(abs)
  return { path: toRelative(postsRoot, abs), bytes: info.size }
}

/** Resolve one browser-supplied path, or refuse it. */
function resolvePost(postsRoot, rel) {
  // ponytail: lexical check only; a symlink already inside posts is not caught.
  // Single-user local checkout, and the posts tree is the user's own.
  if (typeof rel !== 'string' || !rel.trim()) throw httpError(400, '缺少文件路径')
  if (rel.includes('\0')) throw httpError(400, '非法文件路径')
  const abs = path.resolve(postsRoot, rel)
  const inside = path.relative(postsRoot, abs)
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
    throw httpError(400, `路径必须在 src/content/posts 内：${rel}`)
  }
  if (!/\.md$/i.test(abs)) throw httpError(400, '只允许 .md 文件')
  return abs
}

function toRelative(postsRoot, abs) {
  return path.relative(postsRoot, abs).split(path.sep).join('/')
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let oversized = false
    req.on('data', (chunk) => {
      if (oversized) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        // Drain the rest instead of destroying the socket: a response sent
        // before the body ends shows up in the browser as a failed fetch.
        oversized = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (oversized) reject(httpError(413, '请求体超过 4 MiB'))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

/**
 * Refuse writes that do not come from the page itself.
 *
 * Browsers attach `Sec-Fetch-Site` to every request; a missing header means a
 * direct HTTP client (local tooling), which this plugin trusts.
 */
function assertSameOrigin(req) {
  const site = String((req.headers && req.headers['sec-fetch-site']) || '')
  if (site && site !== 'same-origin' && site !== 'none') throw httpError(403, '只接受同源请求')
}

/** `application/json` cannot be sent cross-origin without a CORS preflight. */
function assertJson(req) {
  const type = String((req.headers && req.headers['content-type']) || '').toLowerCase()
  if (!type.includes('application/json')) throw httpError(415, '请求体必须是 application/json')
}
