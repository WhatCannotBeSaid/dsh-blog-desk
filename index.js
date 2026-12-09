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
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import os from 'node:os'
import path from 'node:path'

export const name = 'blog-desk'
export const inject = ['webServer']

/** Where the blog checkout lives unless the loader config overrides it. */
const DEFAULT_REPO_ROOT = path.join(os.homedir(), 'Blog')
/** Posts live here; the value is fixed by the Astro theme, not by config. */
const POSTS_SUBPATH = ['src', 'content', 'posts']
/** Where a root chosen from the page is remembered. */
const SETTINGS_FILE = 'blog-desk.json'
/**
 * One routing id for this plugin instance.
 *
 * The pi-ai adapter forwards `sessionId` to the provider, and the opencode
 * gateway rejects any request without its `x-opencode-session` header; a plain
 * auxiliary call has no Session, so it carries this stable id instead.
 */
const AI_SESSION_ID = randomUUID()
const AI_SYSTEM_PROMPT = [
  '你是中文博客编辑。只输出一个 JSON 对象，不要 Markdown 代码块，不要解释。',
  '字段：category（一个 2～6 字的类别名，若能归入给出的候选分类就用候选分类原文）、',
  'description（中文摘要，80～120 字，一段话）、tags（3～6 个短标签的字符串数组，不要带 #）。',
  '只依据给出的正文概括，不要编造正文里没有的内容。',
].join('')
/** A heading or fence that disappears means the model dropped a section. */
/**
 * The Humanizer-zh rules, condensed for one call: keep every fact and hedge,
 * keep the author's voice, fix only real prose problems, leave Markdown
 * structure alone, and answer with the body and nothing else.
 */
const POLISH_SYSTEM_PROMPT = [
  '你是中文文章编辑，按下面的规则润色用户给出的 Markdown 正文。',
  '只输出润色后的正文本身：不要解释、不要前言后记、不要 ``` 围栏、不要复述规则。',
  '',
  '1. 保留全部信息与确定程度：不新增事实、数字、名字、日期、经历、引文、来源或结论；',
  '   不把「可能」写成「确定」，不删否定、范围、条件、时间、归因，不改作者立场。',
  '2. 保留作者的语域与第一人称口吻；随笔保留原有的态度、幽默与犹豫。',
  '3. 只改确实存在的问题：空泛铺垫与起跑句、同义复读、格言式伪深度、硬凑三段式、',
  '   装饰性拔高（「标志着」「彰显了」）、AI 高频空词、客服腔、套话收尾、',
  '   「随着……的发展」式空背景、堆叠的「的」、「进行＋动词」、被动句堆叠。',
  '4. 中文标点用全角；中文与英文、数字之间补空格。',
  '5. Markdown 结构原样保留：标题层级与数量、列表顺序与条目、表格、代码块与行内代码、',
  '   链接文本与地址、引用块、$…$ 与 $$…$$ 公式、图片。只改其中的散文文字。',
  '6. 前文已经通顺的句子不要为了改而改；没有问题的段落可以原样返回。',
].join('\n')

/** Where the page's chosen root is remembered, per profile. */
function settingsPath() {
  const dir = process.env.DSH_PROFILE_DIR
    ? path.join(process.env.DSH_PROFILE_DIR, 'data')
    : path.join(os.homedir(), '.dsh')
  return path.join(dir, SETTINGS_FILE)
}

function readPersistedRoot() {
  try {
    const value = JSON.parse(readFileSync(settingsPath(), 'utf8'))
    return typeof value.root === 'string' ? value.root : ''
  } catch {
    return ''
  }
}

function persistRoot(root) {
  const file = settingsPath()
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  writeFileSync(temp, JSON.stringify({ root }, null, 2), 'utf8')
  renameSync(temp, file)
}

/** A blog root is a directory whose `src/content/posts` already exists. */
function resolveBlogRoot(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const root = path.resolve(value.trim())
  const postsRoot = path.join(root, ...POSTS_SUBPATH)
  try {
    if (!statSync(postsRoot).isDirectory()) return null
  } catch {
    return null
  }
  return { root, postsRoot }
}

export function apply(ctx, config) {
  const webServer = ctx.get('webServer')
  // A non-web profile has no server; the loader entry still counts as activated.
  if (!webServer) return

  const configuredRoot = String((config && config.repoRoot) || DEFAULT_REPO_ROOT)
  const configured = resolveBlogRoot(configuredRoot)
  // A root chosen in the page wins over the configuration; both must already
  // look like a blog checkout, so a stale saved path falls back to the config.
  let current = resolveBlogRoot(readPersistedRoot()) || configured
  if (!current) {
    throw new Error(
      `blog-desk：文章目录不存在：${path.join(path.resolve(configuredRoot), ...POSTS_SUBPATH)}。请在 cordis.patch.yml 的 config.repoRoot 写正确的博客仓库根。`,
    )
  }

  // One publish at a time: two runs would interleave git add/commit/push in
  // the same worktree.
  let publishing = false
  const publishOnce = async (req) => {
    if (publishing) throw httpError(409, '已有发布在进行')
    publishing = true
    try {
      return await handlePublish(req, current.root)
    } finally {
      publishing = false
    }
  }

  // AI is optional: without the llm service or a usable default model the fill
  // still writes the required fields and falls back to the rule-based prose.
  const io = {
    llm: () => ctx.get('llm'),
    route: () => {
      const configured = (config && config.llm) || {}
      if (configured.provider && configured.model) {
        return { provider: configured.provider, model: configured.model }
      }
      const model = ctx.get('agentDefaultModel')
      const selection = model && typeof model.currentSelection === 'function' ? model.currentSelection() : null
      return selection && selection.provider && selection.model ? selection : null
    },
  }
  const suggest = (input, picked) => suggestWithModel(io, input, picked)
  const aiDeps = {
    suggest,
    route: io.route,
    llm: io.llm,
    providers: () => {
      const llm = ctx.get('llm')
      if (!llm || typeof llm.listProviders !== 'function') return []
      try {
        return (llm.listProviders() || [])
          .map((item) => (typeof item === 'string' ? item : item.provider || item.name || ''))
          .filter(Boolean)
      } catch {
        return []
      }
    },
  }

  const routes = [
    {
      kind: 'exact',
      path: '/blog-desk/posts',
      handler: (req, res) => run(res, () => listPosts(current.postsRoot, current.root)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/file',
      handler: (req, res) => run(res, () => handleFile(req, current.postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/publish',
      handler: (req, res) => run(res, () => publishOnce(req)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/frontmatter',
      handler: (req, res) => run(res, () => handleFrontmatter(req, current.postsRoot, aiDeps)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/polish',
      handler: (req, res) => run(res, () => handlePolish(req, current.postsRoot, aiDeps)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/rename',
      handler: (req, res) => run(res, () => handleRename(req, current.postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/delete',
      handler: (req, res) => run(res, () => handleDelete(req, current.postsRoot)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/root',
      handler: (req, res) =>
        run(res, () =>
          handleRoot(req, (next) => {
            current = next
          }),
        ),
    },
    {
      kind: 'exact',
      path: '/blog-desk/pending',
      handler: (req, res) => run(res, () => handlePending(current.root)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/history',
      handler: (req, res) => run(res, () => handleHistory(current.root)),
    },
    {
      kind: 'exact',
      path: '/blog-desk/models',
      handler: (req, res) => run(res, () => modelChoices(ctx.get('llm'), io.route())),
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

/**
 * Send one post to the Windows recycle bin.
 *
 * Deletion is deliberate and recoverable: Node has no recycle API, so the
 * bundled PowerShell does it, and the path travels through the environment
 * rather than the command line so a name with quotes cannot change the script.
 */
function recycleFile(abs) {
  return new Promise((resolve, reject) => {
    const script =
      "Add-Type -AssemblyName Microsoft.VisualBasic; " +
      "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:BD_RECYCLE, 'OnlyErrorDialogs', 'SendToRecycleBin')"
    const child = spawn('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, BD_RECYCLE: abs },
      windowsHide: true,
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(httpError(500, `移入回收站失败：${stderr.trim() || `退出码 ${code}`}`))
    })
  })
}

/** Delete one post after confirming it exists inside the posts directory. */
async function handleDelete(req, postsRoot) {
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
  try {
    await fs.access(abs)
  } catch {
    throw httpError(404, '文件不存在')
  }
  await recycleFile(abs)
  return { path: payload.path }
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
async function handleFrontmatter(req, postsRoot, aiDeps) {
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

  // A model picked in the panel; refuse ids the service cannot serve so the
  // page shows a real reason instead of a provider error mid-stream.
  let picked = null
  if (typeof payload.provider === 'string' && typeof payload.model === 'string') {
    const checker = aiDeps && typeof aiDeps.llm === 'function' ? aiDeps.llm() : null
    if (!(await modelExists(checker, payload.provider, payload.model))) {
      throw httpError(400, `模型不可用：${payload.provider} / ${payload.model}`)
    }
    picked = { provider: payload.provider, model: payload.model }
  }

  const abs = resolvePost(postsRoot, payload.path)
  let content
  try {
    content = await fs.readFile(abs, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw httpError(404, `文件不存在：${payload.path}`)
    throw error
  }

  const stem = path.basename(abs, path.extname(abs))
  const body = splitFrontmatter(content).body

  // Required fields first, so a model failure never leaves a post unpublishable.
  const base = fillFrontmatter(content, stem)
  let next = base.content
  const added = [...base.added]
  let ai = null
  // `ai: false` writes only the by-rule fields: creating a post must not spend
  // a model call or pre-empt the fields the writer still wants to choose.
  const wantAi = payload.ai !== false

  if (wantAi && aiDeps && needsContentFields(next)) {
    const route = picked || aiDeps.route() || {}
    try {
      const categories = await collectCategories(postsRoot)
      const idea = await aiDeps.suggest({
        title: stem,
        category: frontValue(next, 'category'),
        body,
        categories,
      }, picked)
      ai = { used: true, error: '', provider: route.provider || '', model: route.model || '' }
      if (idea.category && !hasField(next, 'category')) {
        next = setFrontmatterField(next, 'category', `category: ${yamlString(idea.category)}`)
        added.push('category')
      }
      if (idea.description && !hasField(next, 'description')) {
        next = setFrontmatterField(next, 'description', `description: ${yamlString(idea.description)}`)
        added.push('description')
      }
      if (idea.tags.length > 0 && !hasField(next, 'tags')) {
        next = setFrontmatterField(
          next,
          'tags',
          `tags:\n${idea.tags.map((tag) => `  - ${yamlString(tag)}`).join('\n')}`,
        )
        added.push('tags')
      }
    } catch (error) {
      // A model failure writes nothing extra: guessed prose would look like a
      // real summary, so the missing fields stay empty and the panel says why.
      const message = error && error.message ? error.message : String(error)
      // Provider ids turn "it failed" into "this route is missing".
      const available = typeof aiDeps.providers === 'function' ? aiDeps.providers() : []
      const suffix = available.length > 0 ? `（可用路由：${available.join(', ')}）` : ''
      ai = { used: false, error: `${message}${suffix}`, provider: route.provider || '', model: route.model || '' }
      console.error('[blog-desk] AI fill failed:', message)
    }
  }

  const uniq = [...new Set(added)]
  if (next !== content) await fs.writeFile(abs, next, 'utf8')
  return { path: toRelative(postsRoot, abs), added: uniq, content: next, ai }
}

/**
 * Polish the prose of one post.
 *
 * Only the body is sent (the front matter is cut off first), and the front
 * matter is spliced back untouched. Nothing is written here: the page applies
 * the result to its own editor, so autosave stays the only writer and the edit
 * stays undoable.
 */
async function handlePolish(req, postsRoot, aiDeps) {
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

  let picked = null
  if (typeof payload.provider === 'string' && typeof payload.model === 'string') {
    const checker = aiDeps && typeof aiDeps.llm === 'function' ? aiDeps.llm() : null
    if (!(await modelExists(checker, payload.provider, payload.model))) {
      throw httpError(400, `模型不可用：${payload.provider} / ${payload.model}`)
    }
    picked = { provider: payload.provider, model: payload.model }
  }

  const abs = resolvePost(postsRoot, payload.path)
  let content = typeof payload.content === 'string' ? payload.content : ''
  if (!content) {
    try {
      content = await fs.readFile(abs, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') throw httpError(404, `文件不存在：${payload.path}`)
      throw error
    }
  }

  const { front, body, bom } = splitFrontmatter(content)
  const gap = /^\n*/.exec(body)[0]
  const prose = body.slice(gap.length)
  if (!prose.trim()) throw httpError(400, '正文为空，没有可润色的内容')

  const polished = await polishChunks(aiDeps, prose, picked)
  if (!polished) throw httpError(502, '模型没有返回文字')
  const next =
    front === null ? `${bom}${polished}` : `${bom}---\n${front}\n---\n${gap}${polished}`
  return {
    path: toRelative(postsRoot, abs),
    content: next,
    before: prose.length,
    after: polished.length,
  }
}

/** One polish call per segment; the article is split, never cut. */
const POLISH_CHUNK_CHARS = 6000

/**
 * Polish the whole article in segments that fit one answer.
 *
 * The text is cut only at blank lines outside fences and math blocks, so the
 * model never sees half a code block; the polished pieces are joined back with
 * the paragraph break the cut consumed.
 */
async function polishChunks(aiDeps, prose, picked) {
  const parts = []
  for (const segment of polishSegments(prose, POLISH_CHUNK_CHARS)) {
    parts.push(await polishSegment(aiDeps, segment, picked))
  }
  return parts.join('\n\n')
}

/** Cut at blank lines outside fences and math; every char lands in one segment. */
function polishSegments(prose, target) {
  const lines = prose.split('\n')
  const cuts = [0]
  let offset = 0
  let fence = false
  let math = false
  let since = 0
  for (const line of lines) {
    offset += line.length + 1
    if (/^\s*(?:```|~~~)/.test(line)) fence = !fence
    if (/^\s*\$\$/.test(line)) math = !math
    const blank = line.trim() === ''
    if (blank && !fence && !math && offset - since >= target) {
      // Cut before the blank line: the break itself becomes the join.
      cuts.push(offset - line.length - 1)
      since = offset
    }
  }
  const segments = []
  for (let index = 0; index < cuts.length; index += 1) {
    const start = cuts[index]
    const end = index + 1 < cuts.length ? cuts[index + 1] : prose.length
    const text = prose.slice(start, end).replace(/^\n+/, '')
    if (text.trim()) segments.push(text)
  }
  return segments
}

/** Polish one segment; a cut-off answer is retried on its two halves. */
async function polishSegment(aiDeps, text, picked) {
  const result = await polishText(aiDeps, text, picked)
  const polished = stripFence(result.text)
  if (!polished) throw new Error('模型没有返回文字')
  if (result.finishKind !== 'length') return polished
  const halves = splitInTwo(text)
  if (!halves) {
    throw new Error(
      '润色输出被截断（finish=length），这一段没有可切分的边界，正文未改动',
    )
  }
  const left = await polishSegment(aiDeps, halves.left, picked)
  const right = await polishSegment(aiDeps, halves.right, picked)
  return `${left}${halves.sep}${right}`
}

/**
 * Cut one segment in two, closest to the middle.
 *
 * The join keeps the original break: a blank line rejoins as a paragraph
 * break, a plain newline as a line break, and a mid-sentence cut glues the
 * halves back with nothing.
 */
function splitInTwo(text) {
  const lines = text.split('\n')
  let offset = 0
  let fence = false
  let math = false
  const blank = []
  const lineStarts = []
  for (const line of lines) {
    const start = offset
    offset += line.length + 1
    if (/^\s*(?:```|~~~)/.test(line)) fence = !fence
    if (/^\s*\$\$/.test(line)) math = !math
    if (!fence && !math) {
      if (line.trim() === '') blank.push(start)
      else if (start > 0) lineStarts.push(start)
    }
  }
  const middle = text.length / 2
  const nearest = (positions) =>
    positions.reduce((best, pos) => (Math.abs(pos - middle) < Math.abs(best - middle) ? pos : best))
  const cutAt = (positions) => (positions.length > 0 ? nearest(positions) : -1)

  let cut = cutAt(blank)
  let sep = '\n\n'
  if (cut <= 0) {
    cut = cutAt(lineStarts)
    sep = '\n'
  }
  if (cut <= 0 && !fence) {
    // One long line: split after a sentence mark.
    const marks = []
    const re = /[。！？；]/g
    let match
    while ((match = re.exec(text)) !== null) marks.push(match.index + 1)
    cut = cutAt(marks)
    sep = ''
  }
  if (cut <= 0 || cut >= text.length) return null
  const left = text.slice(0, cut).trimEnd()
  const right = text.slice(cut).replace(/^\n+/, '')
  return left && right ? { left, right, sep } : null
}

/** Stream one polish call and return the model's prose and why it stopped. */
async function polishText(aiDeps, prose, picked) {
  const llm = aiDeps && typeof aiDeps.llm === 'function' ? aiDeps.llm() : null
  if (!llm || typeof llm.stream !== 'function') throw new Error('模型服务不可用')
  const route = picked || (aiDeps && typeof aiDeps.route === 'function' ? aiDeps.route() : null)
  if (!route) throw new Error('没有可用的默认模型')

  let text = ''
  let failure = null
  let finishKind = ''
  try {
    const request = {
      provider: route.provider,
      model: route.model,
      sessionId: AI_SESSION_ID,
      system: POLISH_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: prose }] }],
    }
    for await (const chunk of llm.stream(request)) {
      if (!chunk) continue
      if (chunk.type === 'text-delta') {
        text += chunk.text || ''
      } else if (chunk.type === 'finish') {
        const end = chunk.reason && typeof chunk.reason === 'object' ? chunk.reason : chunk
        finishKind = String(end.kind || '')
        if (end.kind === 'error' || end.kind === 'aborted') {
          failure = end.failure || { message: String(end.kind) }
        }
      }
    }
  } catch (error) {
    throw new Error(error && error.message ? error.message : String(error))
  }
  if (failure) throw new Error(failure.message || '模型调用失败')
  if (!text.trim()) throw new Error(`模型没有返回文字（finish=${finishKind || 'none'}）`)
  return { text, finishKind }
}

/** Models sometimes wrap the answer in a fence even when told not to. */
function stripFence(text) {
  const trimmed = String(text).trim()
  const fenced = /^```[A-Za-z0-9_-]*\n([\s\S]*?)\n```$/.exec(trimmed)
  return (fenced ? fenced[1] : trimmed).trim()
}

/** Ask the configured model for a description and tags, and validate the reply. */
async function suggestWithModel(io, input, picked) {
  const llm = io.llm()
  if (!llm || typeof llm.stream !== 'function') throw new Error('模型服务不可用')
  const route = picked || io.route()
  if (!route) throw new Error('没有可用的默认模型')

  let text = ''
  let failure = null
  let finishKind = ''
  try {
    const request = {
      provider: route.provider,
      model: route.model,
      sessionId: AI_SESSION_ID,
      system: AI_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: [
                `标题：${input.title}`,
                `现有分类：${input.categories.length > 0 ? input.categories.join('、') : '（无）'}`,
                `当前分类：${input.category || '未填'}`,
                '',
                '正文：',
                input.body,
              ].join('\n'),
            },
          ],
        },
      ],
    }
    for await (const chunk of llm.stream(request)) {
      if (!chunk) continue
      if (chunk.type === 'text-delta') {
        text += chunk.text || ''
      } else if (chunk.type === 'finish') {
        // The adapter contract puts the reason inside the terminal chunk;
        // accept a bare `kind` too so an adapter variant cannot hide a failure.
        const end = chunk.reason && typeof chunk.reason === 'object' ? chunk.reason : chunk
        finishKind = String(end.kind || '')
        if (end.kind === 'error' || end.kind === 'aborted') {
          failure = end.failure || { message: String(end.kind) }
        }
      }
    }
  } catch (error) {
    throw new Error(error && error.message ? error.message : String(error))
  }

  if (failure) throw new Error(failure.message || '模型调用失败')
  const idea = parseSuggestion(text)
  if (!idea) {
    throw new Error(
      `模型没有返回可用的 JSON（finish=${finishKind || 'none'}，${text.length} 字）：${text.trim() || '（无内容）'}`,
    )
  }
  return idea
}

/** The model picker's options: every serviceable route and its models. */
async function modelChoices(llm, defaultRoute) {
  const empty = { default: defaultRoute || null, routes: [] }
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return empty
  let providers = []
  try {
    providers = llm.listProviders() || []
  } catch {
    return empty
  }
  const routes = []
  for (const info of providers) {
    const id = typeof info === 'string' ? info : info && (info.id || info.provider)
    if (!id) continue
    let models = []
    try {
      models = (await llm.listModels(id)) || []
    } catch {
      continue
    }
    if (models.length === 0) continue
    routes.push({
      provider: id,
      name: (info && info.name) || id,
      models: models.map((model) => ({ id: model.id, name: model.name || model.id })),
    })
  }
  return { default: defaultRoute || null, routes }
}

/** A picked route must be one the service lists, or the page learns why. */
async function modelExists(llm, provider, model) {
  if (!llm || typeof llm.listModels !== 'function') return false
  try {
    const models = await llm.listModels(provider)
    return (models || []).some((item) => item.id === model)
  } catch {
    return false
  }
}

/** Tolerate code fences and prose around a JSON object; reject anything else. */
function parseSuggestion(text) {
  const raw = String(text || '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  let value
  try {
    value = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const category = typeof value.category === 'string'
    ? value.category.trim().replace(/["'#]/g, '')
    : ''
  const description = typeof value.description === 'string' ? value.description.trim() : ''
  const tags = Array.isArray(value.tags)
    ? [...new Set(
        value.tags
          .filter((tag) => typeof tag === 'string')
          .map((tag) => tag.trim().replace(/^#+/, '').trim())
          .filter(Boolean),
      )]
    : []
  if (!category && !description && tags.length === 0) return null
  return { category, description, tags }
}

/** Front matter helpers used by the AI merge. */
function frontOf(content) {
  return splitFrontmatter(content).front || ''
}

function hasField(content, key) {
  return new RegExp(`^${key}[ \\t]*:`, 'm').test(frontOf(content))
}

function needsContentFields(content) {
  return !hasField(content, 'category') || !hasField(content, 'description') || !hasField(content, 'tags')
}

/** Categories already used by posts, so the model can reuse one instead of inventing. */
async function collectCategories(postsRoot) {
  const seen = new Set()
  for (const abs of await walk(postsRoot)) {
    let text = ''
    try {
      text = await fs.readFile(abs, 'utf8')
    } catch {
      continue
    }
    const value = frontValue(text, 'category')
    if (value) seen.add(value)
  }
  return [...seen]
}

function frontValue(content, key) {
  const match = new RegExp(`^${key}[ \\t]*:[ \\t]*(.*)$`, 'm').exec(frontOf(content))
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : ''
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
 * The required fields: `title` from the filename and `published` from today.
 * A field that is already there is never touched; the content fields come from
 * the model in `handleFrontmatter`.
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
    let done = false

    const settle = (ok) => {
      if (done) return
      done = true
      resolve({ ok, output: stripAnsi(output) })
    }

    child.stdout.on('data', (chunk) => {
      output += decoder.write(chunk)
    })
    child.on('error', (error) => {
      output += `\n[blog-desk] 启动失败：${error.message}`
      settle(false)
    })
    child.on('close', (code) => {
      output += decoder.end()
      settle(code === 0)
    })
  })
}

/** The online addresses the publish script prints, one per published post. */
function extractUrls(output) {
  const matches = output.match(/https?:\/\/[^\s"'<>）)]+\/posts\/[^\s"'<>）)]*/g) || []
  return [...new Set(matches)]
}

function stripAnsi(text) {
  return text.replace(/\u001B\[[0-9;]*m/g, '')
}

/**
 * List every post with the metadata the sidebar shows: the file name (the
 * title), whether it is a draft, and when it last changed. Tags and categories
 * are aggregated here so the panel can suggest values already in use.
 */
async function listPosts(postsRoot, repoRoot) {
  const files = await walk(postsRoot)
  const posts = []
  const tags = new Set()
  const categories = new Set()
  for (const abs of files) {
    const rel = toRelative(postsRoot, abs)
    let text = ''
    let modified = 0
    try {
      ;[text, modified] = await Promise.all([
        fs.readFile(abs, 'utf8'),
        fs.stat(abs).then((stat) => stat.mtimeMs),
      ])
    } catch {
      continue
    }
    const draft = frontValue(text, 'draft').toLowerCase() === 'true'
    const category = frontValue(text, 'category')
    if (category) categories.add(category)
    for (const tag of frontList(text, 'tags')) tags.add(tag)
    posts.push({ path: rel, name: rel.replace(/\.md$/i, ''), draft, modified })
  }
  posts.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name, 'zh-Hans-CN'))
  return {
    root: postsRoot,
    siteRoot: repoRoot,
    siteTitle: await readSiteTitle(repoRoot),
    posts,
    tags: [...tags].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    categories: [...categories].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
  }
}

/** The YAML list under `key` in a post's front matter, inline or block form. */
function frontList(content, key) {
  const front = frontOf(content)
  const lines = front ? front.split(/\r?\n/) : []
  const start = lines.findIndex((line) => new RegExp(`^${key}[ \\t]*:`).test(line))
  if (start === -1) return []
  const inline = /^[^:]+:[ \t]*\[(.*)\][ \t]*$/.exec(lines[start])
  if (inline) {
    return inline[1]
      .split(',')
      .map((item) => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  }
  const out = []
  for (let index = start + 1; index < lines.length; index += 1) {
    const item = /^[ \t]*-[ \t]+(.*)$/.exec(lines[index])
    if (!item) break
    out.push(item[1].trim().replace(/^["']|["']$/g, ''))
  }
  return out.filter(Boolean)
}

/** Run a git command in the repository and return its stdout. */
function runGit(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout)
      else reject(httpError(500, `git ${args.join(' ')} 失败：${stderr.trim() || `退出码 ${code}`}`))
    })
  })
}

/** Posts whose working-tree state differs from HEAD: what a publish would carry. */
async function handlePending(repoRoot) {
  const output = await runGit(['status', '--porcelain', '--', 'src/content/posts'], repoRoot)
  const changed = output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 3)
    .map((line) => ({ status: line.slice(0, 2).trim() || '?', path: line.slice(3).trim() }))
  return { changed }
}

/** The last commits that touched posts, newest first. */
async function handleHistory(repoRoot) {
  const output = await runGit(
    ['log', '--oneline', '-8', '--', 'src/content/posts'],
    repoRoot,
  )
  const commits = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const space = line.indexOf(' ')
      return { sha: space === -1 ? line : line.slice(0, space), subject: space === -1 ? '' : line.slice(space + 1) }
    })
  return { commits }
}

/**
 * Adopt a blog root chosen in the page: it must already contain the posts
 * directory, then it replaces the configured root for every later request.
 */
async function handleRoot(req, applyRoot) {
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
  if (!payload || typeof payload.root !== 'string') throw httpError(400, '缺少根目录')

  const next = resolveBlogRoot(payload.root)
  if (!next) {
    throw httpError(400, `不是博客仓库根（缺少 ${POSTS_SUBPATH.join('/')}）：${payload.root}`)
  }
  persistRoot(next.root)
  applyRoot(next)
  return listPosts(next.postsRoot, next.root)
}

/**
 * The blog's display name, read from the theme config.
 *
 * The theme's `site.title` is the only stable source a plugin can read without
 * running the site; an unreadable or renamed config degrades to the default
 * label instead of failing the page.
 */
async function readSiteTitle(repoRoot) {
  try {
    const text = await fs.readFile(path.join(repoRoot, 'src', 'config.ts'), 'utf8')
    const match = /site\s*:\s*\{[\s\S]*?title\s*:\s*['"`]([^'"`]+)['"`]/.exec(text)
    return match ? match[1].trim() : ''
  } catch {
    return ''
  }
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
    req.on('data', (chunk) => {
      chunks.push(chunk)
    })
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'))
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
