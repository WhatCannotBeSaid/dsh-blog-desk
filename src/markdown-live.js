/**
 * CodeMirror 6 editor for the live view.
 *
 * Obsidian-style "live preview": the Markdown syntax marks are hidden and the
 * text carries its rich styles, while the lines the selection touches keep
 * their source visible. Everything runs from a single ViewPlugin, so the tree
 * scan stays inside the viewport and re-runs only when the document, the
 * selection, or the viewport changes.
 *
 * This module is React-free on purpose: the plugin's client half runs its UI
 * through the harness `react` module, but CodeMirror only needs a DOM parent.
 * `renderMath` is injected by the caller so the KaTeX loader stays shared.
 *
 * @module dsh-blog-desk/markdown-live
 */
import { Decoration, EditorView, keymap, placeholder as cmPlaceholder, ViewPlugin, WidgetType } from '@codemirror/view'
import { EditorState, StateField } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'

/** Marks that disappear while their line is not being edited. */
const HIDDEN = Decoration.replace({})

/** Character-level styles for the text a mark wraps. */
const MARKS = {
  StrongEmphasis: Decoration.mark({ class: 'cm-strong' }),
  Emphasis: Decoration.mark({ class: 'cm-em' }),
  Strikethrough: Decoration.mark({ class: 'cm-strike' }),
  InlineCode: Decoration.mark({ class: 'cm-code' }),
  Link: Decoration.mark({ class: 'cm-link' }),
  Image: Decoration.mark({ class: 'cm-link' }),
}

/** Whole-line styles; they sit on the line start, not on the node start. */
const LINES = {
  ATXHeading1: Decoration.line({ class: 'cm-h1' }),
  ATXHeading2: Decoration.line({ class: 'cm-h2' }),
  ATXHeading3: Decoration.line({ class: 'cm-h3' }),
  ATXHeading4: Decoration.line({ class: 'cm-h4' }),
  Blockquote: Decoration.line({ class: 'cm-quote' }),
}

/** Syntax marks: hidden unless the line is part of the selection. */
const MARKS_TO_HIDE = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'QuoteMark', 'LinkMark', 'URL'])

/** A bullet replaces its source mark; ordered markers stay readable as-is. */
class BulletWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const node = document.createElement('span')
    node.className = 'cm-bullet'
    node.textContent = '•'
    return node
  }

  ignoreEvent() {
    return true
  }
}

/** A formula is replaced by the rendered node KaTeX builds. */class MathWidget extends WidgetType {
  constructor(text, display, renderMath) {
    super()
    this.text = text
    this.display = display
    this.renderMath = renderMath
  }

  eq(other) {
    return other.text === this.text && other.display === this.display
  }

  toDOM() {
    // A span, not a div: CodeMirror inserts widgets inside the line, and a
    // block element there breaks measurement.
    const node = document.createElement('span')
    node.className = this.display ? 'cm-math-block' : 'cm-math'
    node.textContent = this.text
    this.renderMath(node, this.text, this.display)
    return node
  }

  /** Clicks place the caret at the widget edge, revealing the source line. */
  ignoreEvent() {
    return false
  }
}

/** One line of table-cell Markdown: code, bold, italic, strike, or a link. */
const INLINE_PATTERN = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|\[[^\]]+\]\([^)\s]+\))/g

/** Only http(s), mail and relative targets become links. */
function safeHref(url) {
  return /^(?:https?:\/\/|mailto:|\/|#|\.{1,2}\/)/i.test(url) ? url : '#'
}

/**
 * Cell text to inline tokens, so the table widget can build DOM nodes without
 * ever assigning HTML. Nesting is single-level on purpose: a cell is one line.
 * @returns tokens in document order: `{type: 'text'|'code'|'strong'|'em'|'del'|'link'}`.
 */
export function parseInline(text) {
  const tokens = []
  const source = String(text || '')
  let last = 0
  for (const match of source.matchAll(INLINE_PATTERN)) {
    if (match.index > last) tokens.push({ type: 'text', text: source.slice(last, match.index) })
    const raw = match[0]
    if (raw.startsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) })
    } else if (raw.startsWith('**')) {
      tokens.push({ type: 'strong', text: raw.slice(2, -2) })
    } else if (raw.startsWith('~~')) {
      tokens.push({ type: 'del', text: raw.slice(2, -2) })
    } else if (raw.startsWith('*')) {
      tokens.push({ type: 'em', text: raw.slice(1, -1) })
    } else {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(raw)
      tokens.push({ type: 'link', text: link[1], href: safeHref(link[2]) })
    }
    last = match.index + raw.length
  }
  if (last < source.length) tokens.push({ type: 'text', text: source.slice(last) })
  return tokens
}

/** Fill one table cell from its inline tokens. */
function fillCell(cell, text) {
  for (const token of parseInline(text)) {
    if (token.type === 'text') {
      cell.appendChild(document.createTextNode(token.text))
      continue
    }
    if (token.type === 'link') {
      const link = document.createElement('a')
      link.href = token.href
      link.textContent = token.text
      link.target = '_blank'
      link.rel = 'noreferrer'
      cell.appendChild(link)
      continue
    }
    const inline = document.createElement({ code: 'code', strong: 'strong', em: 'em', del: 'del' }[token.type])
    if (token.type === 'code') inline.className = 'cm-code'
    inline.textContent = token.text
    cell.appendChild(inline)
  }
}

/** Pipe table source to rows; the delimiter row only proves it is a table. */
function parseTableRows(text) {
  const rows = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) =>
      line
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .split('|')
        .map((cell) => cell.trim()),
    )
  if (rows.length < 2) return null
  if (!rows[1].every((cell) => /^:?-+:?$/.test(cell))) return null
  rows.splice(1, 1)
  return rows
}

/**
 * Blocks the live view draws as one widget: pipe tables and code blocks.
 * A whole block is replaced, which a ViewPlugin may not do across line breaks,
 * so these live in a StateField. A block under the selection stays as source.
 * @returns `{kind, from, to}` plus rows (table) or lang/text (code).
 */
export function stateBlocksFor(state) {
  const tree = ensureSyntaxTree(state, state.doc.length, 50) || syntaxTree(state)
  const blocks = []
  tree.iterate({
    enter: (node) => {
      if (node.name === 'Table') {
        const first = state.doc.lineAt(node.from)
        const last = state.doc.lineAt(Math.max(node.from, node.to - 1))
        const rows = parseTableRows(state.sliceDoc(first.from, last.to))
        if (rows) blocks.push({ kind: 'table', from: first.from, to: last.to, rows })
        return false
      }
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
        const first = state.doc.lineAt(node.from)
        const last = state.doc.lineAt(Math.max(node.from, node.to - 1))
        const lines = state.sliceDoc(first.from, last.to).split('\n')
        const fenced = /^```/.test(lines[0])
        const lang = fenced ? (/^```+\s*([^\s`]+)/.exec(lines[0]) || [])[1] || '' : ''
        const body = fenced
          ? lines.slice(1, /^\s*```+\s*$/.test(lines[lines.length - 1]) ? -1 : undefined).join('\n')
          : lines.join('\n')
        blocks.push({ kind: 'code', from: first.from, to: last.to, lang, text: body })
        return false
      }
    },
  })
  return blocks.filter(
    (block) =>
      !state.selection.ranges.some((range) => range.from <= block.to && range.to >= block.from),
  )
}

/** The rendered table; clicking it puts the caret back into the source. */
class TableWidget extends WidgetType {
  constructor(rows, from) {
    super()
    this.rows = rows
    this.from = from
  }

  eq(other) {
    return other.from === this.from && JSON.stringify(other.rows) === JSON.stringify(this.rows)
  }

  toDOM() {
    const wrap = document.createElement('div')
    wrap.className = 'cm-block'
    wrap.dataset.blockFrom = String(this.from)
    const table = document.createElement('table')
    table.className = 'cm-table'
    const [header, ...body] = this.rows
    if (header) {
      const thead = document.createElement('thead')
      const tr = document.createElement('tr')
      for (const cell of header) {
        const th = document.createElement('th')
        fillCell(th, cell)
        tr.appendChild(th)
      }
      thead.appendChild(tr)
      table.appendChild(thead)
    }
    const tbody = document.createElement('tbody')
    for (const row of body) {
      const tr = document.createElement('tr')
      for (const cell of row) {
        const td = document.createElement('td')
        fillCell(td, cell)
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    wrap.appendChild(table)
    return wrap
  }

  ignoreEvent() {
    return false
  }
}

/** A fenced block draws as one preformatted box; clicking reveals its source. */
class CodeWidget extends WidgetType {
  constructor(text, lang, from) {
    super()
    this.text = text
    this.lang = lang
    this.from = from
  }

  eq(other) {
    return other.text === this.text && other.lang === this.lang && other.from === this.from
  }

  toDOM() {
    const pre = document.createElement('pre')
    pre.className = 'cm-codeblock'
    pre.dataset.blockFrom = String(this.from)
    const code = document.createElement('code')
    if (this.lang) code.className = `language-${this.lang}`
    code.textContent = this.text
    pre.appendChild(code)
    return pre
  }

  ignoreEvent() {
    return false
  }
}

function buildBlockDecorations(state) {
  const ranges = stateBlocksFor(state).map((block) => {
    const widget =
      block.kind === 'table'
        ? new TableWidget(block.rows, block.from)
        : new CodeWidget(block.text, block.lang, block.from)
    return Decoration.replace({ block: true, widget }).range(block.from, block.to)
  })
  return ranges.length > 0 ? Decoration.set(ranges, true) : Decoration.none
}

/** Whole-document block rendering; recomputed when the doc or selection moves. */
function blockField() {
  return StateField.define({
    create: (state) => buildBlockDecorations(state),
    update(decorations, transaction) {
      if (!transaction.docChanged && !transaction.selection) return decorations
      return buildBlockDecorations(transaction.state)
    },
    provide: (field) => EditorView.decorations.from(field),
  })
}

/** Inline formulas need no whitespace at either edge and no currency trap. */
const INLINE_MATH = /\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g
/** Display formulas are single-line here; a multi-line one keeps its source. */
const BLOCK_MATH = /\$\$(?!\s)([^$\n]+?)(?<!\s)\$\$/g

/**
 * A plain description of one decoration, so the reveal rule can be tested
 * without a DOM: `hide` removes a mark, `mark` styles a span, `line` styles the
 * whole row, `bullet` swaps a list dash for a dot, and `math` replaces a
 * formula with its rendered node.
 * @returns descriptors in document order for the given viewport.
 */
export function collectLiveRanges(state, visible, activeLines) {
  const ranges = []
  const codeBlockLines = new Set()
  const tableLines = new Set()
  const inlineCode = []
  const push = (kind, from, to, extra) => {
    // Line decorations are zero-width by nature; every other kind needs a span.
    if (kind !== 'line' && to <= from) return
    ranges.push({ kind, from, to, ...extra })
  }

  // The tree may not have parsed the viewport yet (no view drives the parser,
  // and the parser works in chunks); force a bounded parse so code fences are
  // known before the formula scan runs.
  const upto = visible.length > 0 ? visible[visible.length - 1].to : state.doc.length
  const tree = ensureSyntaxTree(state, upto, 50) || syntaxTree(state)
  for (const window of visible) {
    tree.iterate({
      from: window.from,
      to: window.to,
      enter: (node) => {
        const name = node.name
        const lineStart = state.doc.lineAt(node.from).from
        const lineNumber = state.doc.lineAt(node.from).number
        const revealed = activeLines.has(lineNumber)

        if (name === 'Table') {
          // The table renders as one block from the state field; its own lines
          // take no inline decorations.
          const last = state.doc.lineAt(node.to).number
          for (let number = lineNumber; number <= last; number += 1) tableLines.add(number)
          return false
        }

        if (name === 'InlineCode') inlineCode.push([node.from, node.to])
        if (name === 'FencedCode' || name === 'CodeBlock') {
          // The whole block renders from the state field; its source takes no
          // inline decoration, so a revealed fence keeps its backticks.
          const last = state.doc.lineAt(node.to).number
          for (let number = lineNumber; number <= last; number += 1) codeBlockLines.add(number)
          return false
        }

        if (name === 'ListMark') {
          // Ordered markers ("1.") stay visible; a bullet becomes a dot.
          if (!revealed && /^[-*+]$/.test(state.sliceDoc(node.from, node.to))) {
            push('bullet', node.from, node.to)
          }
          return
        }

        if (name === 'Blockquote') {
          // The quote style is per line, so a multi-line quote stays boxed.
          const last = state.doc.lineAt(node.to).number
          for (let number = lineNumber; number <= last; number += 1) {
            const line = state.doc.line(number)
            push('line', line.from, line.from, { name: 'Blockquote' })
          }
          return
        }

        if (MARKS_TO_HIDE.has(name)) {
          // Reveal the marks on the edited line; hide them everywhere else.
          if (!revealed) push('hide', node.from, node.to)
          return
        }
        if (MARKS[name]) {
          push('mark', node.from, node.to, { name })
          return
        }
        if (LINES[name]) push('line', lineStart, lineStart, { name })
      },
    })
  }

  // Formulas are not part of the Markdown tree: scan the visible lines only,
  // and never inside code, where a dollar sign means a dollar sign.
  const insideInlineCode = (from, to) =>
    inlineCode.some(([start, end]) => from < end && to > start)
  for (const window of visible) {
    const first = state.doc.lineAt(window.from).number
    const last = state.doc.lineAt(window.to).number
    for (let number = first; number <= last; number += 1) {
      if (activeLines.has(number) || codeBlockLines.has(number) || tableLines.has(number)) continue
      const line = state.doc.line(number)
      if (!line.text.includes('$')) continue

      const blocks = [...line.text.matchAll(BLOCK_MATH)]
      const covered = blocks.map((match) => [match.index, match.index + match[0].length])
      for (const match of blocks) {
        const from = line.from + match.index
        const to = from + match[0].length
        if (insideInlineCode(from, to)) continue
        push('math', from, to, { text: match[1].trim(), display: true })
      }
      for (const match of line.text.matchAll(INLINE_MATH)) {
        if (covered.some(([start, end]) => match.index >= start && match.index < end)) continue
        const from = line.from + match.index
        const to = from + match[0].length
        if (insideInlineCode(from, to)) continue
        push('math', from, to, { text: match[1].trim(), display: false })
      }
    }
  }

  return ranges
}

/**
 * One decoration set for everything visible.
 *
 * The cursor line is the whole reveal rule: Obsidian shows the raw marks on the
 * line being edited and nowhere else. Ranges covering several lines reveal all
 * of them, so a selection never leaves markup half hidden.
 */
function buildDecorations(view, renderMath) {
  const { state } = view
  const activeLines = new Set()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.to).number
    for (let line = first; line <= last; line += 1) activeLines.add(line)
  }

  const ranges = []
  for (const item of collectLiveRanges(state, view.visibleRanges, activeLines)) {
    if (item.kind === 'hide') {
      ranges.push(HIDDEN.range(item.from, item.to))
    } else if (item.kind === 'bullet') {
      ranges.push(Decoration.replace({ widget: new BulletWidget() }).range(item.from, item.to))
    } else if (item.kind === 'mark') {
      ranges.push(MARKS[item.name].range(item.from, item.to))
    } else if (item.kind === 'line') {
      ranges.push(LINES[item.name].range(item.from))
    } else if (item.kind === 'math') {
      const widget = new MathWidget(item.text, item.display, renderMath)
      ranges.push(Decoration.replace({ widget }).range(item.from, item.to))
    }
  }
  return Decoration.set(ranges, true)
}

/**
 * What Enter should insert to continue the current list item or quote.
 * An empty item ends the construct instead of growing it.
 * @returns `{insert}` for a continuation, `{replace: ''}` to end, or null.
 */
export function continuationFor(lineText, caret) {
  const before = String(lineText).slice(0, Math.max(0, caret))
  const match = /^(\s*)([-*+]|\d+[.)]|>)\s+/.exec(before)
  if (!match) return null
  const indent = match[1]
  const marker = match[2]
  if (before === `${indent}${marker} `) return { replace: '' }
  let next = marker
  if (/^\d/.test(marker)) next = `${parseInt(marker, 10) + 1}${marker.slice(-1)}`
  return { insert: `\n${indent}${next} ` }
}

/** Enter in a list or quote continues its marker. */
function continueMarkup(target) {
  const { state, dispatch } = target
  const range = state.selection.main
  if (!range.empty) return false
  // A dash inside a fence is code, not a list.
  for (let node = syntaxTree(state).resolveInner(range.from); node; node = node.parent) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'CodeText') return false
  }
  const line = state.doc.lineAt(range.from)
  const plan = continuationFor(line.text, range.from - line.from)
  if (!plan) return false
  if (plan.replace !== undefined) {
    dispatch(state.update({ changes: { from: line.from, to: range.from, insert: plan.replace } }))
  } else {
    dispatch(state.update({ changes: { from: range.from, insert: plan.insert } }))
  }
  return true
}

/**
 * A replaced block is atomic: CodeMirror moves the caret to its nearest edge,
 * which reads as "clicked this line, caret landed on the next". The widget
 * carries its source offset, so a click moves the selection into the block and
 * the state field then reveals the raw source.
 */
const blockClickHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target
    const element =
      target && typeof target.closest === 'function' ? target.closest('[data-block-from]') : null
    if (!element) return false
    const from = Number(element.dataset.blockFrom)
    if (!Number.isFinite(from)) return false
    event.preventDefault()
    view.dispatch({ selection: { anchor: from } })
    view.focus()
    return true
  },
})

/** The live-preview extension; `renderMath` renders one formula into a node. */
function livePreview(renderMath) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view, renderMath)
      }

      update(update) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildDecorations(update.view, renderMath)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}

/**
 * Mount one editor into `parent`.
 * @param parent - the element the editor fills.
 * @param options - initial text, the change callback, the math renderer, and an
 *   optional placeholder shown on an empty document.
 * @returns handles for external doc replacement, focus, and teardown.
 */
export function createMarkdownEditor(parent, options) {
  let quiet = false
  const extensions = [
    history(),
    keymap.of([
      { key: 'Enter', run: continueMarkup },
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    markdown({ base: markdownLanguage }),
    EditorView.lineWrapping,
    blockField(),
    blockClickHandler,
    livePreview(options.renderMath),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged || quiet) return
      options.onChange(update.state.doc.toString())
    }),
  ]
  if (options.placeholder) extensions.push(cmPlaceholder(options.placeholder))

  const view = new EditorView({
    state: EditorState.create({ doc: options.value || '', extensions }),
    parent,
  })

  return {
    /** Replace the whole document without reporting it as a user edit. */
    setValue(text) {
      if (view.state.doc.toString() === text) return
      quiet = true
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
      quiet = false
    },
    focus() {
      view.focus()
    },
    destroy() {
      view.destroy()
    },
  }
}
