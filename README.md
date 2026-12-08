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

The bundle patch ships `repoRoot: 'C:\Blog'`. To point the desk elsewhere, set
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
accidental click stays recoverable. The front matter is a form that peeks
on hover and pins when clicked; one button flips between **Live** (typora-style editing:
every row is rendered, the row being edited shows its source, Enter splits a row and
Backspace at its start merges) and **Source** (the whole raw file). The preview covers a
small Markdown subset and typesets `$…$` / `$$…$$` math through KaTeX loaded from
the CDN; without the CDN the TeX source stays visible. The file name is the source of
truth: renaming the file rewrites `title`, and saving keeps the two equal. The
panel covers the theme's whole front matter schema. Clicking the blog's name opens
the native folder chooser (Electron on the desktop app, the Host chooser on Web)
and adopts the picked root, checking `<root>/src/content/posts` first; the choice
is remembered per profile, and a missing chooser falls back to typing the path.
A list toggle folds the
left column away. A `.pages.yml` is not consumed yet. Editing is plain text with
monospace styling — no rendered preview, because a live preview of an UnoCSS theme
is not trustworthy outside a real build.

## Boundaries

The browser half never touches the filesystem. Five Host routes under `/blog-desk`
do the work: list (`posts`), read and write (`file`), fill (`frontmatter`), rename
(`rename`) and publish (`publish`). Each file route resolves the requested path
against `<repoRoot>/src/content/posts` and rejects anything that escapes it, and
only `.md` files are listed or written. The publish route runs two fixed package
scripts in the repository root — it accepts no command from the page.

## License

MIT.

---

# dsh-blog-desk（中文）

给 Astro 博客用的写作面板，装在 DeepSeek Harness 里。左栏导航区多一个图标，
主区域多一页：列出 `<仓库根>/src/content/posts` 下的 Markdown 文章，点开即可编辑，
`Ctrl+S` 可强制保存，输入停顿时也会自动落盘，也能新建文件；「补全 YAML」让模型补齐缺失的内容字段（必填字段先按规则写），「发布」负责校验、提交与推送，构建仍交给博客自己的流水线。

博客仓库位置是配置项，不是代码里的常量。

## 安装

需要 DeepSeek Harness 0.2.2 及以上，Web 或桌面端。

1. 打开 **插件**，把本目录作为本地插件添加。
2. 插件管理器若提示重启，重启一次；图标出现在左栏导航区。

## 配置

bundle patch 默认 `repoRoot: 'C:\Blog'`。要换仓库，改 `blog-desk` 这一行的
`config.repoRoot`：

```yaml
- id: blog-desk
  name: dsh-blog-desk
  config:
    repoRoot: 'D:\sites\my-blog'
```

页头会显示解析出来的文章目录；`<仓库根>/src/content/posts` 不存在时插件直接报错，
不会静默启动。

## 范围

写、补、发。**补全**会让当前模型补上缺失的内容字段（`category`、`description`、`tags`），
已有值一律不动；`title`（取文件名）与 `published`（取当天）先按规则写好，
模型不可用时这些字段保持为空并报出原因，不拿猜测值冒充补全。
模型默认用应用当前的默认模型，面板里可以另选，选择记在浏览器；服务端会先校验再调用。
`config.llm = { provider, model }` 仍可作为兜底路由。发布按钮先跑仓库自己的 `check-posts`，
通过后才跑 `publish-post`；失败时把命令的完整输出贴回面板。删除文章会先确认，再移入 Windows 回收站，误点可恢复。
front matter 收在悬停面板里，点一下固定；一个按钮在「实时 / 源码」间切换：实时是逐行所见即所得（每行渲染，正在编辑的那行显示源码，回车拆行、行首退格并回上一行），源码是整份原文。
文件名是唯一来源：改名会重写 `title`，保存时两者保持一致。面板覆盖主题的全部 front matter 字段。
点站点名会打开原生目录选择器（桌面走 Electron，Web 走宿主选择器），选中的根目录先校验
`<root>/src/content/posts`，按 profile 记住；没有选择器时退回手输路径。
列表可折叠。暂不读取 `.pages.yml`。
编辑是等宽纯文本，没有实时渲染预览——UnoCSS 主题的实时预览在 `astro dev` 下不可信。

## 边界

浏览器侧不碰文件系统。`/blog-desk` 下五条 Host 路由分别负责列表、读取/写入、补全、改名、发布。
文件路由都把请求路径解析到 `<仓库根>/src/content/posts` 内，越界一律拒绝，且只认 `.md`。
发布路由只在仓库根跑两条固定的 package 脚本，不接受页面上传来的命令。

## 许可证

MIT。
