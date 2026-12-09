/**
 * dsh-blog-desk — browser half.
 *
 * Two seats:
 *   - `sidebar.panellist` gets the navigation icon; the Host switches the main
 *     column by id, and `layout.selectPanel` is the fallback when it does not.
 *   - `main` is the writing page, keyed `blog-desk` so the entry and the panel
 *     share one id.
 *
 * The page owns no file access: every list, read and write goes through the
 * Host half's `/blog-desk` routes, which validate the path themselves.
 */
import { createMarkdownEditor } from './src/markdown-live.js'

window.__ModuleLoader__.load({
  id: 'dsh-blog-desk',

  factory(require) {
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState } = React

    const PANEL_ID = 'blog-desk'
    const NS = 'blog-desk'
    const STYLE_ID = 'blog-desk-styles'
    const API = '/blog-desk'
    /** Remembers the last opened post so leaving the panel and coming back resumes it. */
    const LAST_KEY = 'blog-desk:last-file'
    /** Whether the post list is folded away. */
    const LIST_KEY = 'blog-desk:list'
    /** The model picked for the fill button. */
    const MODEL_KEY = 'blog-desk:model'

    const DICT = {
      zh: {
        nav: '博客',
        title: '博客写作',
        newPlaceholder: '新文件名，例如 随笔/标题',
        saved: '已保存',
        unsaved: '未保存',
        publish: '发布',
        publishing: '发布中…',
        published: '已发布',
        publishFailed: '发布失败',
        delete: '删除',
        confirmDelete: '把这篇移入回收站？',
        deleted: '已移入回收站',
        fill: '补全 YAML',
        filled: '已补全',
        fillNothing: '没有需要补的字段',
        aiFallback: 'AI 补全失败',
        fillStale: '内容刚改动过，请再点一次',
        fieldTitle: '标题',
        fieldPublished: '日期',
        fieldUpdated: '更新日期',
        fieldCategory: '分类',
        fieldLang: '语言',
        fieldAbbrlink: '固定链接',
        fieldPin: '置顶',
        fieldToc: '目录',
        fieldDescription: '描述',
        fieldTags: '标签',
        more: '更多',
        less: '收起',
        polish: '润色',
        polishing: '润色中…',
        polishConfirm: '润色会替换正文（front matter 不动），继续？',
        polished: '已润色',
        fieldDraft: '草稿',
        liveView: '实时',
        sourceView: '源码',
        model: '模型',
        modelDefault: '默认模型',
        chooseRoot: '选择博客根目录',
        rootChanged: '已切换博客根目录',
        chars: '字',
        filterPlaceholder: '搜索文章',
        noMatch: '没有匹配的文章',
        draftBadge: '草稿',
        pendingTitle: '即将发布',
        pendingEmpty: '文章目录没有待提交的改动',
        confirmPublish: '确认发布',
        cancel: '取消',
        historyTitle: '最近提交',
        fileName: '文件名',
        renamed: '已重命名',
        close: '关闭',
        files: '文章',
        empty: 'src/content/posts 里还没有 Markdown 文件',
        pick: '从左栏选一篇文章，或先新建一个',
        confirmDiscard: '当前文件还没保存，切换会丢掉修改。继续？',
      },
      en: {
        nav: 'Blog',
        title: 'Blog desk',
        newPlaceholder: 'New file, e.g. notes/title',
        saved: 'Saved',
        unsaved: 'Unsaved',
        publish: 'Publish',
        publishing: 'Publishing…',
        published: 'Published',
        publishFailed: 'Publish failed',
        delete: 'Delete',
        confirmDelete: 'Move this post to the recycle bin?',
        deleted: 'Moved to the recycle bin',
        fill: 'Fill YAML',
        filled: 'Filled',
        fillNothing: 'Nothing to fill',
        aiFallback: 'AI fill failed',
        fillStale: 'Content changed, try again',
        fieldTitle: 'Title',
        fieldPublished: 'Date',
        fieldUpdated: 'Updated',
        fieldCategory: 'Category',
        fieldLang: 'Language',
        fieldAbbrlink: 'Permalink',
        fieldPin: 'Pinned',
        fieldToc: 'Contents',
        fieldDescription: 'Description',
        fieldTags: 'Tags',
        more: 'More',
        less: 'Less',
        polish: 'Polish',
        polishing: 'Polishing…',
        polishConfirm: 'Polishing replaces the body (front matter stays). Continue?',
        polished: 'Polished',
        fieldDraft: 'Draft',
        liveView: 'Live',
        sourceView: 'Source',
        model: 'Model',
        modelDefault: 'Default model',
        chooseRoot: 'Choose the blog root',
        rootChanged: 'Blog root changed',
        chars: 'chars',
        filterPlaceholder: 'Search posts',
        noMatch: 'No matching posts',
        draftBadge: 'Draft',
        pendingTitle: 'About to publish',
        pendingEmpty: 'Nothing pending under posts',
        confirmPublish: 'Publish',
        cancel: 'Cancel',
        historyTitle: 'Recent commits',
        fileName: 'File name',
        renamed: 'Renamed',
        close: 'Close',
        files: 'Posts',
        empty: 'No Markdown files under src/content/posts yet',
        pick: 'Pick a post from the left, or create one first',
        confirmDiscard: 'This file has unsaved changes. Switch anyway?',
      },
    }

    const CSS = `
.bd-root {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  /* Follow the host's interface font, including whatever a font plugin sets. */
  font-family: var(--dsw-font-family, inherit);
  font-size: 13px;
  line-height: 1.5;
}
.bd-root *, .bd-root *::before, .bd-root *::after { box-sizing: border-box; }
.bd-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.bd-head__title {
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.bd-head__title:hover { color: var(--dsw-alias-brand-primary); }
.bd-head__title--edit {
  width: 240px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-brand-primary);
  border-radius: 6px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 12px;
  outline: none;
}
.bd-input {
  width: 220px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  outline: none;
}
/* The header's actions stay at the far right; the title never stretches. */
.bd-head > .bd-input { margin-left: auto; }
.bd-input:focus { border-color: var(--dsw-alias-brand-primary); }
.bd-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.bd-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
.bd-btn:disabled { opacity: 0.5; cursor: default; }
.bd-btn--chevron {
  width: 26px;
  padding: 0;
  font-size: 13px;
  line-height: 1;
}
.bd-head__status {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bd-head__status--error { color: var(--dsw-alias-state-error-primary); }
.bd-head__status--warn { color: var(--dsw-alias-state-warn-primary); }
.bd-head__status--ok { color: var(--dsw-alias-state-success-primary); }
.bd-body { flex: 1 1 auto; min-height: 0; display: flex; }
.bd-list {
  flex: 0 0 260px;
  width: 260px;
  padding: 6px;
  overflow: auto;
  border-right: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.bd-file {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.bd-file:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.bd-file.is-active { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.bd-list__tools {
  display: flex;
  gap: 6px;
  padding: 2px 2px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  margin-bottom: 6px;
}
.bd-input--filter { width: 100%; height: 26px; font-size: 12px; }
.bd-draft {
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
}
.bd-head__count { flex: 0 0 auto; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.bd-btn--primary { color: var(--dsw-alias-brand-primary); font-weight: 600; }
.bd-out__actions { display: flex; justify-content: flex-end; gap: 8px; padding: 6px 12px 8px; }
.bd-out__history {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 12px 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.bd-out__history-title { flex: 0 0 100%; }
.bd-out__commit {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
}
.bd-form__chips { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; }
.bd-chip {
  padding: 1px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.bd-chip:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.bd-empty { margin: 10px 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.bd-editor-wrap { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.bd-meta { position: relative; flex: 0 0 auto; }
.bd-form {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 8;
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 6px 10px;
  padding: 10px 16px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 0 0 8px 8px;
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.16);
}
.bd-form:not(.is-pinned) .bd-input { opacity: 0.65; }
.bd-form__more {
  grid-column: 1 / -1;
  justify-self: start;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.bd-form__more:hover { color: var(--dsw-alias-brand-primary); }
.bd-form__foot {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.bd-select {
  height: 26px;
  max-width: 240px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.bd-form__cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bd-form__cell--wide { grid-column: 1 / -1; }
.bd-form__cell--draft {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  align-self: end;
  padding-bottom: 5px;
}
.bd-form__label {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.bd-form .bd-input {
  width: 100%;
  height: 26px;
}
.bd-editor-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 16px 4px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.bd-name {
  flex: 1 1 auto;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 12px;
  outline: none;
}
.bd-name:hover { border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.bd-name:focus { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base); }
.bd-editor {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  padding: 8px 16px 24px;
  border: 0;
  outline: none;
  resize: none;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 13px;
  line-height: 1.7;
  tab-size: 2;
}
.bd-editor::placeholder { color: var(--dsw-alias-state-idle-primary); }
.bd-live {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
}
.bd-live .cm-editor {
  flex: 1 1 auto;
  min-height: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 15px;
}
/* The host marks prose with [data-dss-prose]; font plugins style its descendants
   with !important. Code keeps the host's code family, so it overrides by
   specificity rather than by stylesheet order. */
.bd-live[data-dss-prose] .cm-codeblock,
.bd-live[data-dss-prose] .cm-code,
.bd-live[data-dss-prose] .cm-math,
.bd-live[data-dss-prose] .cm-math-block,
.bd-live[data-dss-prose] .cm-table code {
  font-family: var(--ds-font-family-code, monospace) !important;
}
.bd-live .cm-editor.cm-focused { outline: none; }
.bd-live .cm-scroller {
  font-family: inherit;
  line-height: 1.8;
  padding: 24px 0 28px;
}
.bd-live .cm-content {
  box-sizing: border-box;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 0 24px;
  caret-color: var(--dsw-alias-brand-primary);
}
.bd-live .cm-line { padding: 0 4px; }
.bd-live .cm-h1 { font-size: 1.45em; font-weight: 600; line-height: 1.35; }
.bd-live .cm-h2 { font-size: 1.25em; font-weight: 600; line-height: 1.35; }
.bd-live .cm-h3 { font-size: 1.1em; font-weight: 600; line-height: 1.35; }
.bd-live .cm-h4 { font-weight: 600; }
.bd-live .cm-strong { font-weight: 600; }
.bd-live .cm-em { font-style: italic; }
.bd-live .cm-strike { text-decoration: line-through; }
.bd-live .cm-link { color: var(--dsw-alias-brand-primary); }
.bd-live .cm-code {
  padding: 1px 3px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 0.92em;
}
.bd-live .cm-quote {
  padding-left: 16px;
  border-left: 2px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
}
.bd-live .cm-codeblock {
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 12.5px;
  line-height: 1.6;
  overflow: auto;
}
.bd-live .cm-block { padding: 4px 0; }
.bd-live .cm-bullet { color: var(--dsw-alias-label-secondary); }
.bd-live .cm-table {
  margin: 0;
  border-collapse: collapse;
  font-size: 13px;
}
.bd-live .cm-table th,
.bd-live .cm-table td {
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  text-align: left;
}
.bd-live .cm-table th {
  background: var(--dsw-alias-bg-layer-1);
  font-weight: 600;
}
.bd-live .cm-table code {
  padding: 1px 3px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 0.92em;
}
.bd-live .cm-table a { color: var(--dsw-alias-brand-primary); text-decoration: none; }
.bd-live .cm-math { font-family: var(--ds-font-family-code, monospace); }
.bd-live .cm-math-block { display: inline-block; width: 100%; padding: 2px 0; text-align: center; }
.bd-live .cm-selectionBackground { background: var(--dsw-alias-bg-layer-2) !important; }
.bd-out {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  max-height: 42%;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.bd-out__head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 8px 2px 16px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.bd-out.is-error .bd-out__head { color: var(--dsw-alias-state-error-primary); }
.bd-out__close {
  padding: 2px 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.bd-out__close:hover { background: var(--dsw-alias-bg-layer-2); }
.bd-out__urls {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 16px 4px;
  font-size: 12px;
}
.bd-out__urls a {
  color: var(--dsw-alias-brand-primary);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bd-out__urls a:hover { text-decoration: underline; }
.bd-out__log {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  padding: 4px 16px 8px;
  overflow: auto;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, monospace);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
`

    function makeT(localeSvc) {
      let bound = null
      try {
        if (localeSvc && typeof localeSvc.bind === 'function') bound = localeSvc.bind(NS)
      } catch {
        bound = null
      }
      return (key) => {
        if (bound) {
          try {
            const value = bound(key)
            if (value && value !== key) return value
          } catch {
            /* fall through to the inline table */
          }
        }
        return DICT.zh[key] || key
      }
    }

    /** Lists show names without the Markdown suffix; the full path stays the key. */
    function displayName(rel) {
      return rel.replace(/\.md$/i, '')
    }

    /** The editable name is one segment: the file stays in its folder. */
    function baseName(rel) {
      return displayName(rel).split('/').pop()
    }

    /** One select value carries both halves of a model route. */
    function modelKey(provider, model) {
      return `${provider}\u0001${model}`
    }

    function parseModelKey(key) {
      const parts = String(key || '').split('\u0001')
      return parts.length === 2 && parts[0] && parts[1] ? { provider: parts[0], model: parts[1] } : null
    }

    // #region front matter helpers (exercised by tools/check-client.mjs)
    /**
     * The form edits the same `content` string the source box shows, so the two
     * views cannot disagree and Ctrl+S still saves exactly one thing.
     */
    function bdSplit(text) {
      const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
      let rest = bom ? text.slice(1) : text
      const lead = /^(?:[ \t]*\r?\n)+/.exec(rest)
      if (lead) rest = rest.slice(lead[0].length)
      if (!rest.startsWith('---')) return { front: null, body: text, bom }
      const first = rest.indexOf('\n')
      if (first === -1) return { front: null, body: text, bom }
      const close = rest.indexOf('\n---', first)
      if (close === -1) return { front: null, body: text, bom }
      const front = rest.slice(first + 1, close).replace(/\r\n/g, '\n')
      let body = rest.slice(close + 4)
      if (body.startsWith('\r\n')) body = body.slice(2)
      else if (body.startsWith('\n')) body = body.slice(1)
      return { front, body, bom }
    }

    /** One YAML scalar as text: JSON strings, single quotes, plain values. */
    function bdUnquote(raw) {
      const text = String(raw || '').trim()
      if (!text) return ''
      if (text.startsWith('"') && text.endsWith('"')) {
        try {
          return JSON.parse(text)
        } catch {
          return text.slice(1, -1)
        }
      }
      if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'")
      if (/^[|>][-+]?$/.test(text)) return ''
      return text
    }

    function bdScalar(front, key) {
      const match = new RegExp(`^${key}[ \\t]*:[ \\t]*(.*)$`, 'm').exec(front || '')
      return match ? bdUnquote(match[1]) : ''
    }

    function bdBool(front, key) {
      return bdScalar(front, key).toLowerCase() === 'true'
    }

    function bdList(front, key) {
      const lines = (front || '').split('\n')
      const start = lines.findIndex((line) => new RegExp(`^${key}[ \\t]*:`).test(line))
      if (start === -1) return []
      const inline = /^[^:]+:[ \t]*\[(.*)\][ \t]*$/.exec(lines[start])
      if (inline) return inline[1].split(',').map((item) => bdUnquote(item)).filter(Boolean)
      const out = []
      for (let index = start + 1; index < lines.length; index += 1) {
        const item = /^[ \t]*-[ \t]+(.*)$/.exec(lines[index])
        if (!item) break
        out.push(bdUnquote(item[1]))
      }
      return out
    }

    /** Tags typed in the form: commas and Chinese separators, blanks dropped. */
    function splitTags(text) {
      return String(text || '')
        .split(/[,，、]/)
        .map((item) => item.trim())
        .filter(Boolean)
    }

    /** A JSON string is a valid YAML double-quoted scalar. */
    function bdString(value) {
      return JSON.stringify(String(value))
    }

    /**
     * Replace one top-level key's block in the existing front matter, or append
     * it. Lines of other keys are kept as they are; a file without front matter
     * gains one on the first edit.
     */
    function bdWriteField(content, key, yaml) {
      const { front, body, bom } = bdSplit(content)
      const block = yaml.split('\n')
      if (front === null) {
        return `${bom}---\n${block.join('\n')}\n---\n\n${body}`
      }
      const lines = front.split('\n')
      const keyRe = new RegExp(`^${key}[ \\t]*:`)
      const start = lines.findIndex((line) => keyRe.test(line))
      if (start === -1) {
        return `${bom}---\n${front ? `${front}\n` : ''}${block.join('\n')}\n---\n${body}`
      }
      let end = start + 1
      while (end < lines.length && !/^[A-Za-z_][\w-]*[ \t]*:/.test(lines[end])) end += 1
      const next = [...lines.slice(0, start), ...block, ...lines.slice(end)]
      return `${bom}---\n${next.join('\n')}\n---\n${body}`
    }

    /** Rebuild the file from a front matter block and a body. */
    function bdJoin(front, body, bom) {
      return `${bom}---\n${front}\n---\n${body}`
    }
    // #endregion


    /** One request; a failed status carries the Host's own reason. */
    async function api(url, options) {
      const response = await fetch(url, options)
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok) {
        throw new Error((data && data.error) || `${response.status} ${response.statusText}`)
      }
      return data
    }

    // KaTeX is loaded on first preview with math; the app ships only its fonts.
    const KATEX_JS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js'
    const KATEX_CSS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css'
    let katexPromise = null

    function loadKatex() {
      if (katexPromise) return katexPromise
      katexPromise = new Promise((resolve) => {
        if (globalThis.katex) {
          resolve(globalThis.katex)
          return
        }
        if (typeof document === 'undefined') {
          resolve(null)
          return
        }
        if (!document.querySelector('link[data-bd-katex]')) {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = KATEX_CSS
          link.dataset.bdKatex = '1'
          document.head.appendChild(link)
        }
        const script = document.createElement('script')
        script.src = KATEX_JS
        script.onload = () => resolve(globalThis.katex || null)
        script.onerror = () => resolve(null)
        document.head.appendChild(script)
      })
      return katexPromise
    }

    function Desk({ t, uiWorkspace }) {
      const [posts, setPosts] = useState([])
      const [siteRoot, setSiteRoot] = useState('')
      const [current, setCurrent] = useState('')
      const [content, setContent] = useState('')
      const [dirty, setDirty] = useState(false)
      const [busy, setBusy] = useState(false)
      const [status, setStatus] = useState({ tone: '', text: '' })
      const [newName, setNewName] = useState('')
      const [publishing, setPublishing] = useState(false)
      const [publishResult, setPublishResult] = useState(null)
      // Tags are typed as text, so the field keeps its own text while the
      // separator is still being entered; the source is patched on every change.
      const [tagText, setTagText] = useState('')
      // One button flips between the panel+body view and the raw file.
      // Two views: live shows the body with a rendered preview under it; source
      // shows the whole raw file for hand edits.
      const [view, setView] = useState('live')
      // The editable file name; the title is derived from it, never typed.
      const [nameText, setNameText] = useState('')
      // The metadata panel peeks on hover and stays only when pinned.
      const [hovering, setHovering] = useState(false)
      const [pinned, setPinned] = useState(false)
      // The post list can be folded away while writing.
      const [listOpen, setListOpen] = useState(true)
      // Models offered for the fill button; the key is `provider\u0001model`.
      const [modelRoutes, setModelRoutes] = useState(null)
      const [modelKeyValue, setModelKeyValue] = useState('')
      // The blog's own name, read from the repository config.
      const [siteTitle, setSiteTitle] = useState('')
      // Non-null while a root path is typed by hand (native picker unavailable).
      const [rootEdit, setRootEdit] = useState(null)
      // Values already used across the blog, offered as suggestions.
      const [tagsUsed, setTagsUsed] = useState([])
      const [categoriesUsed, setCategoriesUsed] = useState([])
      // List controls: a name filter for the sidebar.
      const [query, setQuery] = useState('')
      // Non-null while the publish confirmation is open.
      const [pending, setPending] = useState(null)
      // Low-frequency front matter fields stay folded away.
      const [showMore, setShowMore] = useState(false)
      // A polish call is streaming a whole article, so it outlives one tick.
      const [polishing, setPolishing] = useState(false)
      const editorRef = useRef(null)
      const cmHostRef = useRef(null)
      const cmApi = useRef(null)
      const cmBody = useRef('')
      const logRef = useRef(null)
      const metaRef = useRef(null)
      const formRef = useRef(null)
      // Refs keep the mount-time restore from re-running whenever an edit flips
      // `dirty`: a reactive `openFile` in that effect would reload the file from
      // disk and throw the keystrokes away.
      const dirtyRef = useRef(false)
      dirtyRef.current = dirty
      const contentRef = useRef(content)
      contentRef.current = content
      // One write at a time: save, open, fill and publish must not interleave on
      // the Host side, where each one reads and writes the same file or repo.
      const lockRef = useRef(false)

      const refresh = useCallback(async () => {
        const data = await api(`${API}/posts`)
        setPosts(data.posts)
        setTagsUsed(data.tags || [])
        setCategoriesUsed(data.categories || [])
        setSiteRoot(data.siteRoot || '')
        if (data.siteTitle) setSiteTitle(data.siteTitle)
        return data.posts
      }, [])

      const openFile = useCallback(async (rel, force) => {
        if (lockRef.current) return
        if (!force && dirtyRef.current && !window.confirm(t('confirmDiscard'))) return
        lockRef.current = true
        try {
          setBusy(true)
          const data = await api(`${API}/file?path=${encodeURIComponent(rel)}`)
          setCurrent(data.path)
          setContent(data.content)
          setDirty(false)
          setStatus({ tone: '', text: '' })
          setPublishResult(null)
          setPinned(false)
          setHovering(false)
          window.localStorage.setItem(LAST_KEY, data.path)
          if (editorRef.current) editorRef.current.focus()
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [t])

      const doSave = useCallback(async (silent) => {
        if (!current || lockRef.current) return false
        lockRef.current = true
        // The title is derived from the file name: saving keeps the two equal.
        const titled = bdWriteField(content, 'title', `title: ${bdString(baseName(current))}`)
        // Posts that already track `updated` get today's date on every save;
        // posts that never had the field are left alone rather than rewritten.
        const submitted = /^updated[ \t]*:/m.test(bdSplit(titled).front || '')
          ? bdWriteField(titled, 'updated', `updated: ${new Date().toISOString().slice(0, 10)}`)
          : titled
        try {
          // The quiet path (autosave) must not touch `busy`: that flag makes the
          // textarea read-only, so a short save would swallow keystrokes.
          if (!silent) setBusy(true)
          await api(`${API}/file`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: current, content: submitted }),
          })
          // Only what was sent is on disk; typing during the request keeps it dirty.
          setDirty(contentRef.current !== submitted)
          if (contentRef.current === submitted) setContent(submitted)
          setStatus({ tone: 'ok', text: `${t('saved')} · ${new Date().toLocaleTimeString()}` })
          await refresh()
          return true
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
          return false
        } finally {
          lockRef.current = false
          if (!silent) setBusy(false)
        }
      }, [content, current, refresh, t])

      const save = useCallback(async (quiet) => doSave(quiet === true), [doSave])

      // Autosave: typing settles for a moment, then the draft lands on disk.
      // The two-second beat leaves room for a burst of keys; a locked write
      // (fill or publish in flight) skips this round and the next edit retries.
      useEffect(() => {
        if (!current || !dirty) return undefined
        const timer = setTimeout(() => {
          if (!lockRef.current) save(true)
        }, 800)
        return () => clearTimeout(timer)
      }, [content, current, dirty, save])

      // One CodeMirror instance per open file in the live view; it owns the body
      // text, while the front matter stays with the panel.
      useEffect(() => {
        if (view !== 'live' || !current) return undefined
        const host = cmHostRef.current
        if (!host) return undefined
        const body = bdSplit(contentRef.current).body
        const api = createMarkdownEditor(host, {
          value: body,
          placeholder: t('pick'),
          onChange: (next) => {
            cmBody.current = next
            const { front: head, bom } = bdSplit(contentRef.current)
            setContent(head !== null ? bdJoin(head, next, bom) : next)
            setDirty(true)
          },
          renderMath: (node, tex, display) => {
            loadKatex().then((katex) => {
              if (!katex) return
              try {
                katex.render(tex, node, { throwOnError: false, displayMode: display })
              } catch {
                /* keep the TeX source */
              }
            })
          },
        })
        cmApi.current = api
        cmBody.current = body
        return () => {
          api.destroy()
          cmApi.current = null
        }
      }, [current, view, t])

      // External changes (panel edits, a fill, a different file) replace the doc
      // without echoing back as a user edit.
      useEffect(() => {
        const api = cmApi.current
        if (!api) return
        const body = bdSplit(content).body
        if (body === cmBody.current) return
        cmBody.current = body
        api.setValue(body)
      }, [content])

      const fill = useCallback(async () => {
        if (!current || lockRef.current) return
        const submitted = content
        if (dirty && !(await save())) return
        // The route reads the file from disk; edits typed during the save are
        // not there, so filling now would overwrite them.
        if (contentRef.current !== submitted) {
          setStatus({ tone: 'error', text: t('fillStale') })
          return
        }
        if (lockRef.current) return
        lockRef.current = true
        try {
          setBusy(true)
          const data = await api(`${API}/frontmatter`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: current, ...(parseModelKey(modelKeyValue) || {}) }),
          })
          // Same guard after the round trip: keystrokes that arrived meanwhile
          // are not in the file the Host rewrote.
          if (contentRef.current !== submitted) {
            setStatus({ tone: 'error', text: t('fillStale') })
            return
          }
          setContent(data.content)
          setDirty(false)
          setPublishResult(null)
          const filledText = data.added.length > 0 ? `${t('filled')} · ${data.added.join(', ')}` : t('fillNothing')
          const aiError = data.ai && data.ai.error ? data.ai.error : ''
          setStatus({
            tone: aiError ? 'error' : 'ok',
            text: aiError ? `${filledText} · ${t('aiFallback')}: ${aiError}` : filledText,
          })
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [content, current, dirty, save, t])

      /**
       * Polish the body in place. The Host sends back the whole file, so the
       * front matter stays byte-identical; the editor is the only writer and
       * the change stays undoable.
       */
      const polish = useCallback(async () => {
        if (!current || busy || polishing || lockRef.current) return
        if (!window.confirm(t('polishConfirm'))) return
        lockRef.current = true
        setPolishing(true)
        try {
          const data = await api(`${API}/polish`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              path: current,
              content: contentRef.current,
              ...(parseModelKey(modelKeyValue) || {}),
            }),
          })
          setContent(data.content)
          setDirty(true)
          setStatus({
            tone: 'ok',
            text: `${t('polished')} · ${data.before} → ${data.after} ${t('chars')}`,
          })
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setPolishing(false)
        }
      }, [busy, current, modelKeyValue, polishing, t])

      const commitRename = useCallback(async () => {
        if (!current || lockRef.current) return
        const name = nameText.trim()
        if (name === baseName(current)) return
        if (dirty && !(await save())) {
          setNameText(baseName(current))
          return
        }
        if (lockRef.current) return
        lockRef.current = true
        try {
          setBusy(true)
          const data = await api(`${API}/rename`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: current, name }),
          })
          setCurrent(data.path)
          setContent(data.content)
          setDirty(false)
          setPublishResult(null)
          window.localStorage.setItem(LAST_KEY, data.path)
          await refresh()
          setStatus({ tone: 'ok', text: t('renamed') })
        } catch (error) {
          setNameText(baseName(current))
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [current, dirty, nameText, refresh, save, t])

      /** Adopt a new blog root; every later request uses it. */
      async function saveRoot(value) {
        const root = String(value || '').trim()
        if (!root) {
          setRootEdit(null)
          return
        }
        try {
          setBusy(true)
          const data = await api(`${API}/root`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ root }),
          })
          setRootEdit(null)
          setSiteRoot(data.siteRoot || root)
          setSiteTitle(data.siteTitle || '')
          setPosts(data.posts)
          setCurrent('')
          setContent('')
          setDirty(false)
          setStatus({ tone: 'ok', text: t('rootChanged') })
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          setBusy(false)
        }
      }

      /** Native chooser first; typing the path is the fallback. */
      async function chooseRoot() {
        if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') {
          try {
            const picked = await uiWorkspace.pickDirectory()
            if (picked) await saveRoot(picked)
            return
          } catch {
            /* no chooser in this composition: fall through to typing */
          }
        }
        setRootEdit(siteRoot)
      }

      const runPublish = useCallback(async () => {
        if (publishing || lockRef.current) return
        lockRef.current = true
        setPublishing(true)
        setPublishResult(null)
        try {
          const data = await api(`${API}/publish`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          setPublishResult(data)
          setStatus({
            tone: data.ok ? 'ok' : 'error',
            text: data.ok ? t('published') : t('publishFailed'),
          })
        } catch (error) {
          setPublishResult({ ok: false, output: error.message, urls: [] })
          setStatus({ tone: 'error', text: t('publishFailed') })
        } finally {
          lockRef.current = false
          setPublishing(false)
        }
      }, [publishing, t])

      /** Publishing starts by showing what the commit would carry. */
      const openPublish = useCallback(async () => {
        if (!current || publishing || lockRef.current) return
        // Publish what is on screen: save first, and stop when that fails.
        if (dirty && !(await save())) return
        try {
          setBusy(true)
          const [queue, history] = await Promise.all([
            api(`${API}/pending`),
            api(`${API}/history`),
          ])
          setPending({ changed: queue.changed || [], commits: history.commits || [] })
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          setBusy(false)
        }
      }, [current, dirty, publishing, save, t])

      /** Delete every ticked row after one confirmation. */
      /** Deleting is recoverable: the Host sends the file to the recycle bin. */
      const remove = useCallback(async () => {
        if (!current || busy) return
        if (!window.confirm(`${t('confirmDelete')}\n${current}`)) return
        try {
          setBusy(true)
          await api(`${API}/delete`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: current }),
          })
          setCurrent('')
          setContent('')
          setDirty(false)
          setStatus({ tone: 'ok', text: t('deleted') })
          await refresh()
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          setBusy(false)
        }
      }, [busy, current, refresh, t])

      const createFile = useCallback(async () => {
        const raw = newName.trim()
        if (!raw) return
        // The field takes a name, not a filename: `.md` is added unless present.
        const name = /\.md$/i.test(raw) ? raw : `${raw}.md`
        try {
          setBusy(true)
          const data = await api(`${API}/file`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: name, content: '', create: true }),
          })
          // A new post starts with the by-rule fields only; the AI fields stay
          // for the writer to fill on demand.
          await api(`${API}/frontmatter`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: data.path, ai: false }),
          })
          setNewName('')
          await refresh()
          await openFile(data.path, true)
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          setBusy(false)
        }
      }, [newName, openFile, refresh])

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const list = await refresh()
            if (!alive) return
            const last = window.localStorage.getItem(LAST_KEY)
            if (last && list.some((post) => post.path === last)) await openFile(last, true)
          } catch (error) {
            if (alive) setStatus({ tone: 'error', text: error.message })
          }
        })()
        return () => {
          alive = false
        }
      }, [openFile, refresh])

      useEffect(() => {
        const log = logRef.current
        if (log) log.scrollTop = log.scrollHeight
      }, [publishResult])

      // Re-sync the tag field when the file changes underneath it (open, fill),
      // but not while a separator is still being typed.
      useEffect(() => {
        const fromFile = bdList(bdSplit(content).front, 'tags')
        if (fromFile.join('\u0001') !== splitTags(tagText).join('\u0001')) {
          setTagText(fromFile.join(', '))
        }
      }, [content, tagText])

      useEffect(() => {
        setNameText(baseName(current))
      }, [current])

      // A pinned panel closes on any click outside it, or on Escape above.
      useEffect(() => {
        if (!pinned) return undefined
        const onPointerDown = (event) => {
          const meta = metaRef.current
          if (meta && meta.contains(event.target)) return
          setPinned(false)
          setHovering(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        return () => document.removeEventListener('pointerdown', onPointerDown)
      }, [pinned])

      useEffect(() => {
        try {
          if (window.localStorage.getItem(LIST_KEY) === '0') setListOpen(false)
        } catch {
          /* storage unavailable: keep the list open */
        }
      }, [])

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const data = await api(`${API}/models`)
            if (!alive) return
            setModelRoutes(data)
            const offered = (pair) =>
              pair && data.routes.some((route) =>
                route.provider === pair.provider && route.models.some((model) => model.id === pair.model))
            let stored = null
            try {
              stored = JSON.parse(window.localStorage.getItem(MODEL_KEY) || 'null')
            } catch {
              stored = null
            }
            const chosen = offered(stored) ? stored : offered(data.default) ? data.default : null
            if (chosen) setModelKeyValue(modelKey(chosen.provider, chosen.model))
          } catch {
            if (alive) setModelRoutes({ default: null, routes: [] })
          }
        })()
        return () => {
          alive = false
        }
      }, [])

      function onKeyDown(event) {
        if (event.key === 'Escape') {
          setPinned(false)
          setHovering(false)
          return
        }
        const key = String(event.key || '').toLowerCase()
        if (key === 's' && (event.ctrlKey || event.metaKey) && !event.altKey) {
          event.preventDefault()
          save()
        }
      }

      function setField(key, yaml) {
        setContent((previous) => bdWriteField(previous, key, yaml))
        setDirty(true)
      }

      /** One suggestion chip appends its tag to the field. */
      function addTag(tag) {
        const next = splitTags(tagText)
        if (next.includes(tag)) return
        next.push(tag)
        setTagText(next.join(', '))
        setField('tags', `tags:\n${next.map((item) => `  - ${bdString(item)}`).join('\n')}`)
      }

      /** Replace the whole body from its source lines, keeping the front matter. */
      function toggleList() {
        setListOpen((open) => {
          const next = !open
          try {
            window.localStorage.setItem(LIST_KEY, next ? '1' : '0')
          } catch {
            /* storage unavailable */
          }
          return next
        })
      }

      const split = bdSplit(content)
      const front = split.front

      const statusText = status.text || (dirty ? t('unsaved') : '')
      // The filter only narrows the sidebar; the file list itself is already
      // ordered by modification time on the Host.
      const needle = query.trim().toLowerCase()
      const visiblePosts = needle
        ? posts.filter((post) => post.name.toLowerCase().includes(needle))
        : posts
      const children = [
        h(
          'header',
          { className: 'bd-head' },
          h(
            'button',
            {
              className: `bd-btn bd-btn--chevron${listOpen ? ' is-active' : ''}`,
              'aria-pressed': listOpen,
              title: t('files'),
              onClick: toggleList,
            },
            listOpen ? '⟨' : '⟩',
          ),
          rootEdit !== null
            ? h('input', {
                className: 'bd-head__title bd-head__title--edit',
                autoFocus: true,
                value: rootEdit,
                'aria-label': t('chooseRoot'),
                onChange: (event) => setRootEdit(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    saveRoot(rootEdit)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    setRootEdit(null)
                  }
                },
              })
            : h(
                'button',
                {
                  type: 'button',
                  className: 'bd-head__title',
                  title: t('chooseRoot'),
                  onClick: chooseRoot,
                },
                siteTitle || t('title'),
              ),
          statusText
            ? h(
                'span',
                {
                  className: `bd-head__status${status.tone ? ` bd-head__status--${status.tone}` : ''}`,
                  role: 'status',
                },
                statusText,
              )
            : null,
          current
            ? h('span', { className: 'bd-head__count' }, `${content.length} ${t('chars')}`)
            : null,
          h('input', {
            className: 'bd-input',
            value: newName,
            placeholder: t('newPlaceholder'),
            'aria-label': t('newPlaceholder'),
            onChange: (event) => setNewName(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                createFile()
              }
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'bd-btn',
              onClick: () => setView(view === 'live' ? 'source' : 'live'),
            },
            t(view === 'live' ? 'liveView' : 'sourceView'),
          ),
          h(
            'button',
            { className: 'bd-btn', disabled: busy || !current, onClick: remove },
            t('delete'),
          ),
          h(
            'button',
            {
              className: 'bd-btn',
              disabled: busy || polishing || !current,
              onClick: polish,
            },
            polishing ? t('polishing') : t('polish'),
          ),
          h(
            'button',
            {
              className: 'bd-btn',
              disabled: busy || publishing || !current,
              onClick: openPublish,
            },
            publishing ? t('publishing') : t('publish'),
          ),
        ),
      ]

      children.push(
        h(
          'div',
          { className: 'bd-body' },
          listOpen
            ? h(
                'nav',
                { className: 'bd-list', 'aria-label': t('files') },
                h(
                  'div',
                  { className: 'bd-list__tools' },
                  h('input', {
                    className: 'bd-input bd-input--filter',
                    value: query,
                    placeholder: t('filterPlaceholder'),
                    'aria-label': t('filterPlaceholder'),
                    onChange: (event) => setQuery(event.target.value),
                  }),
                ),
                visiblePosts.length === 0
                  ? h('p', { className: 'bd-empty' }, posts.length === 0 ? t('empty') : t('noMatch'))
                  : visiblePosts.map((post) =>
                      h(
                        'button',
                        {
                          key: post.path,
                          type: 'button',
                          title: post.path,
                          className: `bd-file${post.path === current ? ' is-active' : ''}`,
                          onClick: () => openFile(post.path),
                        },
                        post.name,
                        post.draft ? h('span', { className: 'bd-draft' }, t('draftBadge')) : null,
                      ),
                    ),
              )
            : null,
          h(
            'section',
            { className: 'bd-editor-wrap' },
            current
              ? h(
                  'div',
                  {
                    className: 'bd-meta',
                    ref: metaRef,
                    onMouseLeave: () => setHovering(false),
                  },
                  h(
                    'div',
                    { className: 'bd-editor-head' },
                    h('input', {
                      className: 'bd-name',
                      value: nameText,
                      title: current,
                      'aria-label': t('fileName'),
                      spellCheck: false,
                      onMouseEnter: () => setHovering(true),
                      onChange: (event) => setNameText(event.target.value),
                      onKeyDown: (event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          event.currentTarget.blur()
                        } else if (event.key === 'Escape') {
                          event.preventDefault()
                          setNameText(baseName(current))
                          event.currentTarget.blur()
                        }
                      },
                      onBlur: () => commitRename(),
                    }),
                  ),
                  current && (pinned || hovering)
                    ? h(
                        'div',
                        {
                          className: `bd-form${pinned ? ' is-pinned' : ''}`,
                          ref: formRef,
                          onMouseDown: () => setPinned(true),
                        },
                        h(
                          'label',
                          { className: 'bd-form__cell' },
                          h('span', { className: 'bd-form__label' }, t('fieldPublished')),
                          h('input', {
                            className: 'bd-input',
                            type: 'date',
                            readOnly: !pinned,
                            value: bdScalar(front, 'published'),
                            onChange: (event) => {
                              const value = event.target.value
                              if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
                                setField('published', `published: ${value}`)
                              }
                            },
                          }),
                        ),
                        h(
                          'label',
                          { className: 'bd-form__cell' },
                          h('span', { className: 'bd-form__label' }, t('fieldCategory')),
                          h('input', {
                            className: 'bd-input',
                            list: 'bd-categories',
                            readOnly: !pinned,
                            value: bdScalar(front, 'category'),
                            onChange: (event) =>
                              setField('category', `category: ${bdString(event.target.value)}`),
                          }),
                        ),
                        h(
                          'label',
                          { className: 'bd-form__cell bd-form__cell--draft' },
                          h('input', {
                            type: 'checkbox',
                            checked: bdBool(front, 'draft'),
                            onChange: (event) => {
                              setPinned(true)
                              setField('draft', event.target.checked ? 'draft: true' : 'draft: false')
                            },
                          }),
                          h('span', { className: 'bd-form__label' }, t('fieldDraft')),
                        ),
                        h(
                          'label',
                          { className: 'bd-form__cell bd-form__cell--wide' },
                          h('span', { className: 'bd-form__label' }, t('fieldDescription')),
                          h('input', {
                            className: 'bd-input',
                            readOnly: !pinned,
                            value: bdScalar(front, 'description'),
                            onChange: (event) =>
                              setField('description', `description: ${bdString(event.target.value)}`),
                          }),
                        ),
                        h(
                          'label',
                          { className: 'bd-form__cell bd-form__cell--wide' },
                          h('span', { className: 'bd-form__label' }, t('fieldTags')),
                          h('input', {
                            className: 'bd-input',
                            readOnly: !pinned,
                            value: tagText,
                            onChange: (event) => {
                              const value = event.target.value
                              setTagText(value)
                              const next = splitTags(value)
                              setField(
                                'tags',
                                next.length > 0
                                  ? `tags:\n${next.map((tag) => `  - ${bdString(tag)}`).join('\n')}`
                                  : 'tags: []',
                              )
                            },
                          }),
                        ),
                        tagsUsed.length > 0
                          ? h(
                              'div',
                              { className: 'bd-form__chips' },
                              tagsUsed.map((tag) =>
                                h(
                                  'button',
                                  {
                                    key: tag,
                                    type: 'button',
                                    className: 'bd-chip',
                                    onClick: () => addTag(tag),
                                  },
                                  tag,
                                ),
                              ),
                            )
                          : null,
                        h(
                          'datalist',
                          { id: 'bd-categories' },
                          categoriesUsed.map((category) =>
                            h('option', { key: category, value: category }),
                          ),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'bd-form__more',
                            'aria-expanded': showMore,
                            onClick: () => setShowMore((value) => !value),
                          },
                          showMore ? t('less') : t('more'),
                        ),
                        showMore
                          ? [
                              h(
                                'label',
                                { key: 'updated', className: 'bd-form__cell' },
                                h('span', { className: 'bd-form__label' }, t('fieldUpdated')),
                                h('input', {
                                  className: 'bd-input',
                                  type: 'date',
                                  readOnly: !pinned,
                                  value: bdScalar(front, 'updated'),
                                  onChange: (event) => {
                                    const value = event.target.value
                                    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
                                      setField('updated', `updated: ${value}`)
                                    }
                                  },
                                }),
                              ),
                              h(
                                'label',
                                { key: 'lang', className: 'bd-form__cell' },
                                h('span', { className: 'bd-form__label' }, t('fieldLang')),
                                h('input', {
                                  className: 'bd-input',
                                  readOnly: !pinned,
                                  value: bdScalar(front, 'lang'),
                                  onChange: (event) =>
                                    setField('lang', `lang: ${bdString(event.target.value)}`),
                                }),
                              ),
                              h(
                                'label',
                                { key: 'abbrlink', className: 'bd-form__cell' },
                                h('span', { className: 'bd-form__label' }, t('fieldAbbrlink')),
                                h('input', {
                                  className: 'bd-input',
                                  readOnly: !pinned,
                                  value: bdScalar(front, 'abbrlink'),
                                  onChange: (event) =>
                                    setField('abbrlink', `abbrlink: ${bdString(event.target.value)}`),
                                }),
                              ),
                              h(
                                'label',
                                { key: 'pin', className: 'bd-form__cell' },
                                h('span', { className: 'bd-form__label' }, t('fieldPin')),
                                h('input', {
                                  className: 'bd-input',
                                  type: 'number',
                                  min: 0,
                                  readOnly: !pinned,
                                  value: bdScalar(front, 'pin'),
                                  onChange: (event) => {
                                    const value = event.target.value.trim()
                                    if (/^\d+$/.test(value)) setField('pin', `pin: ${Number(value)}`)
                                  },
                                }),
                              ),
                              h(
                                'label',
                                { key: 'toc', className: 'bd-form__cell bd-form__cell--draft' },
                                h('input', {
                                  type: 'checkbox',
                                  checked: bdBool(front, 'toc'),
                                  onChange: (event) => {
                                    setPinned(true)
                                    setField('toc', event.target.checked ? 'toc: true' : 'toc: false')
                                  },
                                }),
                                h('span', { className: 'bd-form__label' }, t('fieldToc')),
                              ),
                            ]
                          : null,
                        h(
                          'div',
                          { className: 'bd-form__foot' },
                          modelRoutes && modelRoutes.routes.length > 0
                            ? h(
                                'select',
                                {
                                  className: 'bd-select',
                                  value: modelKeyValue,
                                  'aria-label': t('model'),
                                  onChange: (event) => {
                                    const value = event.target.value
                                    setModelKeyValue(value)
                                    try {
                                      window.localStorage.setItem(
                                        MODEL_KEY,
                                        JSON.stringify(parseModelKey(value)),
                                      )
                                    } catch {
                                      /* storage unavailable */
                                    }
                                  },
                                },
                                modelKeyValue === ''
                                  ? h('option', { value: '' }, t('modelDefault'))
                                  : null,
                                modelRoutes.routes.map((route) =>
                                  h(
                                    'optgroup',
                                    { key: route.provider, label: route.name },
                                    route.models.map((model) =>
                                      h(
                                        'option',
                                        {
                                          key: modelKey(route.provider, model.id),
                                          value: modelKey(route.provider, model.id),
                                        },
                                        model.name,
                                      ),
                                    ),
                                  ),
                                ),
                              )
                            : null,
                          h('button', { className: 'bd-btn', disabled: busy, onClick: fill }, t('fill')),
                        ),
                      )
                    : null,
                )
              : null,
            view === 'live'
              ? h('div', {
                  className: 'bd-live',
                  ref: cmHostRef,
                  'data-dss-prose': '',
                  'aria-label': t('title'),
                })
              : h('textarea', {
                  ref: editorRef,
                  className: 'bd-editor',
                  value: content,
                  disabled: !current,
                  readOnly: busy,
                  spellCheck: false,
                  placeholder: t('pick'),
                  'aria-label': t('title'),
                  onChange: (event) => {
                    setContent(event.target.value)
                    setDirty(true)
                  },
                }),
          ),
        ),
      )

      if (pending) {
        children.push(
          h(
            'div',
            { className: 'bd-out' },
            h(
              'div',
              { className: 'bd-out__head' },
              h('span', null, t('pendingTitle')),
              h(
                'button',
                {
                  className: 'bd-out__close',
                  'aria-label': t('close'),
                  onClick: () => setPending(null),
                },
                '×',
              ),
            ),
            h(
              'pre',
              { className: 'bd-out__log' },
              pending.changed.length === 0
                ? t('pendingEmpty')
                : pending.changed
                    .map((item) => `${String(item.status).padEnd(2)} ${item.path}`)
                    .join('\n'),
            ),
            pending.commits.length > 0
              ? h(
                  'div',
                  { className: 'bd-out__history' },
                  h('span', { className: 'bd-out__history-title' }, t('historyTitle')),
                  pending.commits.map((commit) =>
                    h(
                      'span',
                      { key: commit.sha, className: 'bd-out__commit', title: commit.sha },
                      commit.subject,
                    ),
                  ),
                )
              : null,
            h(
              'div',
              { className: 'bd-out__actions' },
              h('button', { className: 'bd-btn', onClick: () => setPending(null) }, t('cancel')),
              h(
                'button',
                {
                  className: 'bd-btn bd-btn--primary',
                  disabled: publishing,
                  onClick: () => {
                    setPending(null)
                    runPublish()
                  },
                },
                t('confirmPublish'),
              ),
            ),
          ),
        )
      }

      if (publishResult) {
        const urls = Array.isArray(publishResult.urls) ? publishResult.urls : []
        children.push(
          h(
            'div',
            { className: `bd-out${publishResult.ok ? '' : ' is-error'}` },
            h(
              'div',
              { className: 'bd-out__head' },
              h('span', null, publishResult.ok ? t('published') : t('publishFailed')),
              h(
                'button',
                {
                  className: 'bd-out__close',
                  'aria-label': t('close'),
                  onClick: () => setPublishResult(null),
                },
                '×',
              ),
            ),
            urls.length > 0
              ? h(
                  'div',
                  { className: 'bd-out__urls' },
                  urls.map((url) =>
                    h(
                      'a',
                      { key: url, href: url, target: '_blank', rel: 'noreferrer noopener' },
                      url,
                    ),
                  ),
                )
              : null,
            h('pre', { ref: logRef, className: 'bd-out__log' }, publishResult.output || ''),
          ),
        )
      }

      return h('div', { className: 'bd-root', onKeyDown }, ...children)
    }

    /** Navigation icon: a page with a pen stroke, in the host's current color. */
    function makeIcon(openPanel) {
      return function BlogDeskIcon(props) {
        const size = (props && props.size) || 16
        return h(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
            style: { display: 'block' },
            onClick: () => openPanel(),
          },
          h('path', { d: 'M5 3.5h9.5L19 8v12.5H5z' }),
          h('path', { d: 'M14.5 3.5V8H19' }),
          h('path', { d: 'M8.5 12.5h4.5' }),
          h('path', { d: 'M8.5 16h3' }),
        )
      }
    }

    return {
      inject: ['slots', 'locale', 'layout'],

      apply(ctx) {
        const localeSvc = ctx.get('locale')
        const layoutSvc = ctx.get('layout')
        const t = makeT(localeSvc)
        const disposers = []

        const openPanel = () => {
          try {
            if (layoutSvc && typeof layoutSvc.selectPanel === 'function') layoutSvc.selectPanel(PANEL_ID)
          } catch {
            /* no keyed main entry in this composition — nothing to open */
          }
        }

        if (localeSvc && typeof localeSvc.register === 'function') {
          const dispose = localeSvc.register(NS, DICT)
          if (typeof dispose === 'function') disposers.push(dispose)
        }

        let style = null
        if (!document.getElementById(STYLE_ID)) {
          style = document.createElement('style')
          style.id = STYLE_ID
          style.textContent = CSS
          document.head.appendChild(style)
        }

        const claim = (meta, component) => {
          const dispose = ctx.slots.inject(meta.name, () => ctx.slots.register(meta, component))
          if (typeof dispose === 'function') disposers.push(dispose)
        }

        claim(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => t('nav'), locale: NS },
          makeIcon(openPanel),
        )
        claim({ name: 'main', key: PANEL_ID }, () => h(Desk, { t, uiWorkspace: ctx.get('uiWorkspace') }))

        ctx.effect(
          () => () => {
            for (const dispose of disposers.splice(0)) {
              try {
                dispose()
              } catch {
                /* already disposed by the framework's own unload */
              }
            }
            if (style && style.parentNode) style.parentNode.removeChild(style)
          },
          'blog-desk: client teardown',
        )
      },
    }
  },
})
