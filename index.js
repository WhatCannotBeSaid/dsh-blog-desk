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

/** How much of the first paragraph becomes `description`. */
const DESCRIPTION_CHARS = 120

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
    {
      kind: 'exact',
      path: '/blog-desk/frontmatter',
      handler: (req, res) => run(res, () => handleFrontmatter(req, postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/rename',
      handler: (req, res) => run(res, () => handleRename(req, postsRoot)),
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
 * Add the front-matter fields a post is missing. Existing fields are kept
 * byte for byte; only absent keys are appended, so a hand-written file is never
 * restyled by the fill.
 */
async function handleFrontmatter(req, postsRoot) {
  const method = String(req.method || 'GET').toUpperCase()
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
  if (!payload || typeof payload.path !== 'string') throw httpError(400, '缺少文件路径')

  const abs = resolvePost(postsRoot, payload.path)
  let content
  try {
    content = await fs.readFile(abs, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw httpError(404, `文件不存在：${payload.path}`)
    throw error
  }

  const stem = path.basename(abs, path.extname(abs))
  const filled = fillFrontmatter(content, stem)
  if (filled.added.length > 0) await fs.writeFile(abs, filled.content, 'utf8')
  return { path: toRelative(postsRoot, abs), added: filled.added, content: filled.content }
}

/**
 * Rename a post inside its own folder and set its `title` to the new name.
 *
 * The filename is the source of truth: the title is derived from it, so this is
 * the one place that may overwrite a hand-written title.
 */
async function handleRename(req, postsRoot) {
  const method = String(req.method || 'GET').toUpperCase()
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
  if (!payload || typeof payload.path !== 'string') throw httpError(400, '缺少文件路径')

  const from = resolvePost(postsRoot, payload.path)
  const name = postFileName(payload.name)
  const to = path.join(path.dirname(from), `${name}.md`)

  if (to !== from) {
    let exists = true
    try {
      await fs.access(to)
    } catch {
      exists = false
    }
    if (exists) throw httpError(409, `文件已存在：${toRelative(postsRoot, to)}`)
    await fs.rename(from, to)
  }

  const content = await fs.readFile(to, 'utf8')
  const titled = setFrontmatterField(content, 'title', `title: ${yamlString(name)}`)
  if (titled !== content) await fs.writeFile(to, titled, 'utf8')
  return { path: toRelative(postsRoot, to), content: titled }
}

/** One filename segment: no separators, no Windows-illegal characters. */
function postFileName(value) {
  if (typeof value !== 'string') throw httpError(400, '缺少文件名')
  const name = value.trim().replace(/\.md$/i, '').trim()
  if (!name) throw httpError(400, '文件名不能为空')
  if (name.length > 120) throw httpError(400, '文件名不能超过 120 个字符')
  if (/[\\/:*?"<>|]/.test(name)) throw httpError(400, '文件名不能包含 \\ / : * ? " < > |')
  if (/^[.\s]|[.\s]$/.test(name)) throw httpError(400, '文件名不能以空格或点开头或结尾')
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) throw httpError(400, '这是 Windows 保留文件名')
  return name
}

/** Replace one top-level key in the front matter, or append it. */
function setFrontmatterField(content, key, yaml) {
  const { front, body, bom } = splitFrontmatter(content)
  if (front === null) return content
  const lines = front.split('\n')
  const keyRe = new RegExp(`^${key}[ \\t]*:`)
  const start = lines.findIndex((line) => keyRe.test(line))
  const block = yaml.split('\n')
  if (start === -1) {
    return `${bom}---\n${front ? `${front}\n` : ''}${block.join('\n')}\n---\n${body}`
  }
  let end = start + 1
  while (end < lines.length && !/^[A-Za-z_][\w-]*[ \t]*:/.test(lines[end])) end += 1
  const next = [...lines.slice(0, start), ...block, ...lines.slice(end)]
  return `${bom}---\n${next.join('\n')}\n---\n${body}`
}

/**
 * The fill rules: `title` from the filename, `published` from today,
 * `description` from the first paragraph, `tags` from `#tag` in the body.
 * A field that is already there is never touched.
 */
function fillFrontmatter(content, stem) {
  const { front, body, bom } = splitFrontmatter(content)
  const present = new Set()
  for (const line of front ? front.split(/\r?\n/) : []) {
    const key = /^([A-Za-z_][\w-]*)\s*:/.exec(line)
    if (key) present.add(key[1])
  }

  const additions = []
  const added = []
  if (!present.has('title')) {
    additions.push(`title: ${yamlString(stem)}`)
    added.push('title')
  }
  if (!present.has('published')) {
    additions.push(`published: ${localDate(new Date())}`)
    added.push('published')
  }
  if (!present.has('description')) {
    const description = firstParagraph(body)
    if (description) {
      additions.push(`description: ${yamlString(description)}`)
      added.push('description')
    }
  }
  if (!present.has('tags')) {
    const tags = bodyTags(body)
    if (tags.length > 0) {
      additions.push(`tags:\n${tags.map((tag) => `  - ${yamlString(tag)}`).join('\n')}`)
      added.push('tags')
    }
  }
  if (added.length === 0) return { content, added }

  const block = additions.join('\n')
  if (front === null) return { content: `${bom}---\n${block}\n---\n\n${content.slice(bom.length)}`, added }
  return { content: `${bom}---\n${front ? `${front}\n` : ''}${block}\n---\n${body}`, added }
}

/**
 * Split a leading front-matter block from the body. `front` is null when the
 * file has none; otherwise it is the text between the delimiters, without the
 * delimiters themselves. A byte-order mark or blank lines before the opening
 * `---` still count as the same block — reading them as body would leave the
 * original front matter in the prose and orphan its fields.
 */
function splitFrontmatter(content) {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : ''
  let text = bom ? content.slice(1) : content
  const lead = /^(?:[ \t]*\r?\n)+/.exec(text)
  if (lead) text = text.slice(lead[0].length)

  if (!text.startsWith('---')) return { front: null, body: content, bom }
  const firstBreak = text.indexOf('\n')
  if (firstBreak === -1) return { front: null, body: content, bom }
  const close = text.indexOf('\n---', firstBreak)
  if (close === -1) return { front: null, body: content, bom }

  const front = text.slice(firstBreak + 1, close).replace(/\r\n/g, '\n')
  let body = text.slice(close + 4)
  if (body.startsWith('\r\n')) body = body.slice(2)
  else if (body.startsWith('\n')) body = body.slice(1)
  return { front, body, bom }
}

/** Drop fenced code blocks so prose scanners do not read code as content. */
function stripFenced(text) {
  return text.replace(/^[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?^[ \t]*(?:```|~~~)[^\n]*$/gm, '')
}

/** First paragraph of the body, trimmed to the description budget. */
function firstParagraph(body) {
  const parts = []
  let fenced = false
  let collecting = false
  for (const line of body.split(/\r?\n/)) {
    const text = line.trim()
    if (/^(```|~~~)/.test(text)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    if (!text) {
      if (collecting) break
      continue
    }
    if (!collecting) {
      // A heading, quote, list, table, HTML or image line is not a paragraph.
      if (/^(#|>|[-*+][ \t]|\d+[.)][ \t]|\||<|!\[|---)/.test(text)) continue
      collecting = true
    } else if (/^(#|>|[-*+][ \t]|\d+[.)][ \t]|\||<)/.test(text)) {
      break
    }
    parts.push(text)
  }
  return plainText(parts.join(' ')).slice(0, DESCRIPTION_CHARS)
}

/** Inline Markdown out of a line of prose. */
function plainText(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `#tag` occurrences in prose, code blocks excluded, first spelling wins. */
function bodyTags(body) {
  const text = stripFenced(body).replace(/`[^`\n]*`/g, '')
  const tags = []
  const seen = new Set()
  for (const match of text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)) {
    if (seen.has(match[1])) continue
    seen.add(match[1])
    tags.push(match[1])
  }
  return tags
}

/** A JSON string is a valid YAML double-quoted scalar. */
function yamlString(value) {
  return JSON.stringify(String(value))
}

/** Local calendar date; `published` must stay an unquoted YAML date. */
function localDate(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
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
