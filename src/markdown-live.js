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
}

/** Syntax marks: hidden unless the line is part of the selection. */
const MARKS_TO_HIDE = new Set([
  'HeaderMark',
  'EmphasisMark',
  'CodeMark',
  'QuoteMark',
  'ListMark',
  'LinkMark',
  'URL',
])

/**
 * A plain description of one decoration, so the reveal rule can be tested
 * without a DOM: `hide` removes a mark, `mark` styles a span, `line` styles the
 * whole row, and `math` swaps a formula for its rendered node.
 * @returns descriptors in document order for the given viewport.
 */
export function collectLiveRanges(state, visible, activeLines) {
  const ranges = []
  const push = (kind, from, to, extra) => {
    if (to > from) ranges.push({ kind, from, to, ...extra })
  }

  const tree = syntaxTree(state)
  for (const window of visible) {
    tree.iterate({
      from: window.from,
      to: window.to,
      enter: (node) => {
        const name = node.name
        const lineStart = state.doc.lineAt(node.from).from
        const revealed = activeLines.has(state.doc.lineAt(node.from).number)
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

  // Formulas are not part of the Markdown tree: scan the visible lines only.
  for (const window of visible) {
    const first = state.doc.lineAt(window.from).number
    const last = state.doc.lineAt(window.to).number
    for (let number = first; number <= last; number += 1) {
      if (activeLines.has(number)) continue
      const line = state.doc.line(number)
      if (!line.text.includes('$')) continue
      const blocks = [...line.text.matchAll(/\$\$([^$]+)\$\$/g)]
      const covered = blocks.map((match) => [match.index, match.index + match[0].length])
      for (const match of blocks) {
        const from = line.from + match.index
        push('math', from, from + match[0].length, { text: match[1].trim(), display: true })
      }
      for (const match of line.text.matchAll(/(?<!\$)\$([^$\n]+)\$(?!\$)/g)) {
        if (covered.some(([start, end]) => match.index >= start && match.index < end)) continue
        const from = line.from + match.index
        push('math', from, from + match[0].length, { text: match[1].trim(), display: false })
      }
    }
  }

  return ranges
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
    const node = document.createElement(this.display ? 'div' : 'span')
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
