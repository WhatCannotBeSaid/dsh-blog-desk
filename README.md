# dsh-blog-desk

A writing desk for an Astro blog, inside DeepSeek Harness. It adds one icon to the
sidebar navigation and one page to the main column: the page lists the Markdown
posts under `<repo>/src/content/posts`, opens one for editing, saves it with
`Ctrl+S`, and creates new files.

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

This version writes files only. Publishing (`check-posts`, commit, push) is not
part of it yet; front-matter filling is not either. Editing is plain text with
monospace styling — no rendered preview, because a live preview of an UnoCSS
theme is not trustworthy outside a real build.

## Boundaries

The browser half never touches the filesystem. Three Host routes under
`/blog-desk` do the work: list, read, write. Each one resolves the requested
path against `<repoRoot>/src/content/posts` and rejects anything that escapes
it, and only `.md` files are listed or written.

## License

MIT.

---

# dsh-blog-desk（中文）

给 Astro 博客用的写作面板，装在 DeepSeek Harness 里。左栏导航区多一个图标，
主区域多一页：列出 `<仓库根>/src/content/posts` 下的 Markdown 文章，点开即可编辑，
`Ctrl+S` 保存，也能新建文件。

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

这一版只负责写文件。发布（`check-posts`、commit、push）和 front matter 补全都还没有。
编辑是等宽纯文本，没有实时渲染预览——UnoCSS 主题的实时预览在 `astro dev` 下不可信。

## 边界

浏览器侧不碰文件系统。`/blog-desk` 下三条 Host 路由分别负责列出、读取、写入；
每条都把请求路径解析到 `<仓库根>/src/content/posts` 内，越界一律拒绝，
且只认 `.md`。

## 许可证

MIT。
