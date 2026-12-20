[English](README.md) | [中文](README.zh-CN.md)

# dsh-blog-desk

A writing desk for an Astro blog, inside DeepSeek Harness. It adds one icon to the
sidebar navigation and one page to the main column: the page lists the Markdown
posts under `<repo>/src/content/posts`, opens one for editing, saves it as you
type (a pause lands the draft; `Ctrl+S` forces a save), and creates new files. One button fills the front-matter fields a post is
missing; another validates the posts, commits them and pushes — the site build
stays with the blog's own pipeline.

The blog repository is a configuration value, not a code path. Nothing here
knows where the checkout lives.

## Install

DeepSeek Harness 0.2.2 or newer, Web or Desktop.

1. Open **Plugins** and add this directory as a local plugin.
2. Restart if the plugin manager asks; the icon appears in the sidebar navigation.

## Configure

The bundle patch defaults `repoRoot` to `~/Blog`. To point the desk elsewhere, set
`config.repoRoot` on the `blog-desk` loader entry:

```yaml
- id: blog-desk
  name: dsh-blog-desk
  config:
    repoRoot: 'D:\sites\my-blog'
```

The page reports the resolved posts directory in its header and refuses to start
when `<repoRoot>/src/content/posts` does not exist.

## Scope

Writing, filling and publishing files. **Fill** asks the configured model for the
missing content fields — `category`, `description`, `tags` — and never touches a
field that already has a value; `title` (from the filename) and `published`
(today) are written by rule first; if the model is unavailable the content fields
stay empty and the panel shows why — no guessed summary is written in its place.
The model route defaults to the app's current default model and can be picked in
the panel; the choice is remembered per browser and validated by the Host. Set
`config.llm = { provider, model }` on the loader row to pin the fallback. The
publish button runs the repository's own `check-posts` first and only then
`publish-post`; a failure returns the full command output to the page. Deleting a
post sends the file to the Windows recycle bin after a confirmation, so an
accidental click stays recoverable. The list sorts by modification time, marks
drafts, filters by name and supports deleting several posts at once. Publishing opens
a confirmation that lists the pending files and recent commits before the commit and
push. Tags offer one-click chips and categories a datalist, both built from values
already used in the blog; the header counts characters, Enter continues lists, and a
post that already carries `updated` keeps that date current on save. A **Polish** button
sends the body to the same model with Humanizer-zh editing rules — facts, hedges and
Markdown structure stay put, only real prose problems change — and leaves the front
matter untouched; the edit stays undoable. Long articles are split at paragraph breaks
(never inside a fence or a formula) and polished piece by piece, halving a piece again
when the model cuts its answer short. The front matter is a form that peeks
on hover and pins when clicked; one button flips between **Live** (CodeMirror 6 with
Obsidian-style decorations: syntax marks are hidden and the text is styled, while the
lines the cursor or selection touches show their raw source) and **Source** (plain
text of the whole file). Live covers h1–h4, bold, italic, strikethrough, inline code,
links, quotes, lists, fenced code blocks and pipe tables (the last two render as one
block while the caret is outside them, and table cells carry inline emphasis, code
and links), and typesets `$…$` / `$$…$$` math through
KaTeX loaded from
the CDN; without the CDN the TeX source stays visible. The file name is the source of
truth: renaming the file rewrites `title`, and saving keeps the two equal. The
panel covers the theme's whole front matter schema. Clicking the blog's name opens
the native folder chooser (Electron on the desktop app, the Host chooser on Web)
and adopts the picked root, checking `<root>/src/content/posts` first; the choice
is remembered per profile, and a missing chooser falls back to typing the path.
A list toggle folds the
left column away. A `.pages.yml` is not consumed yet. Live renders Markdown structure
only — it is not the site's theme styling, which needs a real Astro build.

## Development

`client.js` is a build artifact: `client.src.js` plus `src/markdown-live.js` are
bundled by esbuild (`pnpm build`), with CodeMirror and the language packages inlined.
`pnpm check` rebuilds and runs the verification gate, which loads the bundle in a VM,
mounts the page against a stub React, and asserts the decoration rules.

## Boundaries

The browser half never touches the filesystem. Ten Host routes under `/blog-desk`
do the work: list (`posts`), read and write (`file`), fill (`frontmatter`), rename
(`rename`), delete (`delete`), publish (`publish`), the pending queue (`pending`),
publish history (`history`), model choices (`models`) and the blog root (`root`). Each file route resolves the requested path
against `<repoRoot>/src/content/posts` and rejects anything that escapes it, and
only `.md` files are listed or written. The publish route runs two fixed package
scripts in the repository root — it accepts no command from the page.

## License

MITNC-1.0 — see `LICENSE`. Bundled third-party code (CodeMirror, Lezer and their small
runtime helpers) is listed in `THIRD-PARTY-NOTICES.md`; KaTeX is loaded from a CDN
at runtime and is not redistributed here.
