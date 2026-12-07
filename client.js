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

    const DICT = {
      zh: {
        nav: '博客',
        title: '博客写作',
        newPlaceholder: '新文件名，例如 随笔/标题',
        create: '新建',
        save: '保存',
        saved: '已保存',
        unsaved: '未保存',
        publish: '发布',
        publishing: '发布中…',
        published: '已发布',
        publishFailed: '发布失败',
        fill: '补全 YAML',
        filled: '已补全',
        fillNothing: '没有需要补的字段',
        fillStale: '内容刚改动过，请再点一次',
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
        create: 'New',
        save: 'Save',
        saved: 'Saved',
        unsaved: 'Unsaved',
        publish: 'Publish',
        publishing: 'Publishing…',
        published: 'Published',
        publishFailed: 'Publish failed',
        fill: 'Fill YAML',
        filled: 'Filled',
        fillNothing: 'Nothing to fill',
        fillStale: 'Content changed, try again',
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
.bd-head__title { font-weight: 600; }
.bd-head__root {
  min-width: 0;
  flex: 1 1 auto;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
.bd-bar {
  flex: 0 0 auto;
  display: flex;
  gap: 12px;
  min-height: 24px;
  padding: 3px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.bd-bar--error { color: var(--dsw-alias-state-error-primary); }
.bd-bar--ok { color: var(--dsw-alias-state-success-primary); }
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
.bd-empty { margin: 10px 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.bd-editor-wrap { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.bd-editor-head {
  flex: 0 0 auto;
  padding: 8px 16px 4px;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsw-font-mono);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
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
  font-family: var(--dsw-font-mono);
  font-size: 13px;
  line-height: 1.7;
  tab-size: 2;
}
.bd-editor::placeholder { color: var(--dsw-alias-state-idle-primary); }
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
  font-family: var(--dsw-font-mono);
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

    function Desk({ t }) {
      const [posts, setPosts] = useState([])
      const [root, setRoot] = useState('')
      const [current, setCurrent] = useState('')
      const [content, setContent] = useState('')
      const [dirty, setDirty] = useState(false)
      const [busy, setBusy] = useState(false)
      const [status, setStatus] = useState({ tone: '', text: '' })
      const [newName, setNewName] = useState('')
      const [publishing, setPublishing] = useState(false)
      const [publishResult, setPublishResult] = useState(null)
      const editorRef = useRef(null)
      const logRef = useRef(null)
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
        setRoot(data.root)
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
          window.localStorage.setItem(LAST_KEY, data.path)
          if (editorRef.current) editorRef.current.focus()
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [t])

      const save = useCallback(async () => {
        if (!current || lockRef.current) return false
        lockRef.current = true
        const submitted = content
        try {
          setBusy(true)
          await api(`${API}/file`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: current, content: submitted }),
          })
          // Only what was sent is on disk; typing during the request keeps it dirty.
          setDirty(contentRef.current !== submitted)
          setStatus({ tone: 'ok', text: `${t('saved')} · ${new Date().toLocaleTimeString()}` })
          await refresh()
          return true
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
          return false
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [content, current, refresh, t])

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
            body: JSON.stringify({ path: current }),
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
          setStatus({
            tone: 'ok',
            text: data.added.length > 0 ? `${t('filled')} · ${data.added.join(', ')}` : t('fillNothing'),
          })
        } catch (error) {
          setStatus({ tone: 'error', text: error.message })
        } finally {
          lockRef.current = false
          setBusy(false)
        }
      }, [content, current, dirty, save, t])

      const publish = useCallback(async () => {
        if (!current || publishing || lockRef.current) return
        // Publish what is on screen: save first, and stop when that fails.
        if (dirty && !(await save())) return
        if (lockRef.current) return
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
      }, [current, dirty, publishing, save, t])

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
            if (last && list.includes(last)) await openFile(last, true)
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

      function onKeyDown(event) {
        const key = String(event.key || '').toLowerCase()
        if (key === 's' && (event.ctrlKey || event.metaKey) && !event.altKey) {
          event.preventDefault()
          save()
        }
      }

      const children = [
        h(
          'header',
          { className: 'bd-head' },
          h('span', { className: 'bd-head__title' }, t('title')),
          h('span', { className: 'bd-head__root', title: root }, root),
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
            { className: 'bd-btn', disabled: busy || !newName.trim(), onClick: createFile },
            t('create'),
          ),
          h(
            'button',
            {
              className: 'bd-btn',
              disabled: busy || !current || !dirty,
              onClick: save,
            },
            t('save'),
          ),
          h(
            'button',
            {
              className: 'bd-btn',
              disabled: busy || !current,
              onClick: fill,
            },
            t('fill'),
          ),
          h(
            'button',
            {
              className: 'bd-btn',
              disabled: busy || publishing || !current,
              onClick: publish,
            },
            publishing ? t('publishing') : t('publish'),
          ),
        ),
      ]

      const statusText = status.text || (dirty ? t('unsaved') : '')
      children.push(
        h(
          'div',
          { className: `bd-bar${status.tone ? ` bd-bar--${status.tone}` : ''}`, role: 'status' },
          h('span', null, statusText),
          h('span', null, `${t('files')} · ${posts.length}`),
        ),
      )

      children.push(
        h(
          'div',
          { className: 'bd-body' },
          h(
            'nav',
            { className: 'bd-list', 'aria-label': t('files') },
            posts.length === 0
              ? h('p', { className: 'bd-empty' }, t('empty'))
              : posts.map((post) =>
                  h(
                    'button',
                    {
                      key: post,
                      type: 'button',
                      title: post,
                      className: `bd-file${post === current ? ' is-active' : ''}`,
                      onClick: () => openFile(post),
                    },
                    post,
                  ),
                  displayName(post),
                ),
          ),
          h(
            'section',
            { className: 'bd-editor-wrap' },
            current ? h('div', { className: 'bd-editor-head', title: current }, displayName(current)) : null,
            h('textarea', {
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
        claim({ name: 'main', key: PANEL_ID }, () => h(Desk, { t }))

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
