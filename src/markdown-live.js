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
import { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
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
  FencedCode: Decoration.line({ class: 'cm-codeblock' }),
  CodeBlock: Decoration.line({ class: 'cm-codeblock' }),
}

/** Syntax marks: hidden unless the line is part of the selection. */
const MARKS_TO_HIDE = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'QuoteMark', 'LinkMark', 'URL'])

/** Nodes whose lines must never be read as formulas. */
const CODE_BLOCK_NODES = new Set(['FencedCode', 'CodeBlock', 'CodeText'])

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

/** A formula is replaced by the rendered node KaTeX builds. */
class MathWidget extends WidgetType {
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
  const inlineCode = []
  const push = (kind, from, to, extra) => {
    // Line decorations are zero-width by nature; every other kind needs a span.
    if (kind !== 'line' && to <= from) return
    ranges.push({ kind, from, to, ...extra })
  }

  const tree = syntaxTree(state)
  for (const window of visible) {
    tree.iterate({
      from: window.from,
      to: window.to,
      enter: (node) => {
        const name = node.name
        const lineStart = state.doc.lineAt(node.from).from
        const lineNumber = state.doc.lineAt(node.from).number
        const revealed = activeLines.has(lineNumber)

        if (name === 'InlineCode') inlineCode.push([node.from, node.to])
        if (CODE_BLOCK_NODES.has(name)) {
          const last = state.doc.lineAt(node.to).number
          for (let number = lineNumber; number <= last; number += 1) codeBlockLines.add(number)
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
      if (activeLines.has(number) || codeBlockLines.has(number)) continue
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
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown({ base: markdownLanguage }),
    EditorView.lineWrapping,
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
