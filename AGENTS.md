# dsh-blog-desk 项目规则

## 定位（一句话职责）

在 DSH 里为博客仓库（Astro + Retypeset，默认 `~/Blog`）提供写稿与发布面板：左栏导航区一个入口图标，点开主区域写作页，写完点发布即完成 check → commit → push。

不是主题预览器：写作页有「实时 / 源码」两形态，实时形态按 Markdown 语法做渲染（标题、列表、引用、表格、代码块、公式、行内标记），**不是站点 Retypeset 主题的真实样式**——排版以构建产物为准。

## 形态（已确认，勿再争议）

| 项 | 决定 |
|---|---|
| 入口 | 左栏**「导航」区**的一个图标项，槽位 `sidebar.panellist`。**不是** `sidebar.footer.action`，底部卡片形态已否 |
| 页面 | 主区域独立页，槽位 `main`，`options.key` = `blog-desk`；入口 `id` 与 `main` 的 `key` 必须同名 |
| 点击行为 | 优先依赖宿主按 `id` 切换；实测若不切，组件内调 `layout.selectPanel('blog-desk')` 兜底 |
| 不在对话/轨迹旁加 tab | 已明确否掉 |
| 对话挪到右侧栏 | 宿主布局，插件做不到，不做 |

## 宿主事实（已核实，可直接依赖）

### 导航区入口（对标 `dsh-knowledge`）

来源：已装插件 `dsh-knowledge` 的客户端代码，`slots.register` 处约 L5716——

```js
slots.inject("sidebar.panellist", () => slots.register({
  name: "sidebar.panellist",
  id: "knowledge",
  order: 10,
  label: () => t("nav"),
  locale: NS
}, function Icon(props) { return jsx(IconBook, { size: props.size ?? 16 }) }))
```

结论：`sidebar.panellist` 的条目渲染的是**图标**（不是文字行），props 至少含 `size`；同一槽位另有 `@taxueseek/argo-dsh`、`@xmanrui/dsh-im`、`dsh-blackhole-radio-lab` 在用。

### 主区域与切换

来源：另一本地插件 `dsh-blackhole-radio-lab` 的 `client.js`

- `client.js:4456-4459` — 槽位注册统一走 `ctx.slots.inject(meta.name, () => ctx.slots.register(meta, component))`；未声明的槽位注册会抛错。
- `client.js:4495-4498` — 主区域：`claim({ name: 'main', key: PANEL_ID }, component)`。
- `client.js:4468-4474` — 切换主区域：`layoutSvc.selectPanel(PANEL_ID)`，包在 try 里，没有 keyed main entry 时静默失败。
- `@xmanrui/dsh-im` 的写法：`onOpen: () => pageCtx.layout.selectPanel(IM_MAIN_PANEL_ID)`。
- `client.js:4445-4450` / `4452-4454` — 样式用一次性 `<style id>` 注入；文案走 locale 服务 `localeSvc.register(NS, DICT)`。

### Host 侧

来源：`dsh-blackhole-radio-lab` 的 `index.js`

- `index.js:36` — `export const inject = ['webServer']`。
- `index.js:477-483` — `const webServer = ctx.get('webServer')` 后 `webServer.register({...})`，返回 dispose。

官方文档（当前 DSH 0.2.2-rc.5）

- `dsh-doc/references/host-plugin.md:9-27` — bundle 清单与 `cordis.patch.yml` 最小形状。
- `dsh-doc/references/host-plugin.md:31-54` — `locale/en.json` 的 `meta.title` / `meta.description` / `meta.detail`、图标、`files` 清单。
- `dsh-doc/references/user-actions.md:5-11` — UI 动作调 Host 服务方法的官方路径（`ctx.remote.commands.execute()` 一类），且同一操作要同时给 agent 一个 tool。

## 里程碑与验收

### M1 写作页（先做，不做发布）

- 左栏导航区图标入口 + 主区域写作页。
- **仓库根走插件 Config，默认 `~/Blog`**。仓库搬家只改配置，不改代码。
- 列出 `<仓库根>\src\content\posts` 下的 `.md`；打开、编辑、`Ctrl+S` 保存；新建文件。
- Host 侧：`webServer.register` 提供列表 / 读取 / 写入三个路由，只允许 `src/content/posts` 内的路径（必须在服务端校验，不能只靠前端）。
- 验收：新建一个文件 → 输入中文 → 保存 → 切到别的地方再切回 → 内容还在；用别的工具读该文件确认落盘。

### M2 发布按钮

- 面板一个按钮：先跑 `pnpm check-posts`，通过再跑 `pnpm publish-post`，输出与线上地址显示在面板里。
- 禁止绕过 `check-posts`；失败时把完整错误贴出来，不吞。
- 验收：点一次 → 仓库多一个 commit → 推送成功 → 面板打印线上地址。

### M3 规则填 YAML

- `title` 取文件名；缺 `published` 用当天 `YYYY-MM-DD`；`description` 取首段前 N 字；正文里的 `#tag` 收集为 `tags`。
- 只补缺失字段，已有字段一律不动。
- 验收：给一个无 front matter 的文件，填完后 `pnpm check-posts` 通过。

### M4 AI 补全 front matter（已交付）

- 面板一个「补全」按钮，走 DeepSeek（`ctx.llm.stream`，模型在面板里选，选择存 localStorage）。
- 只补缺失字段，已有字段一律不动；`abbrlink` 永不自动填。
- 验收：缺字段的文章点补全 → 补齐 → `pnpm check-posts` 通过。

### M5 写作体验与发布安全（已交付）

- 文件名即标题：改名会重写 `title`，保存时按文件名校准；标题不再单独编辑。
- front matter 面板分主次：日期 / 分类 / 草稿 / 描述 / 标签常驻，更新日期 / 语言 / 固定链接 / 置顶 / 目录收进「更多」。
- 删除进回收站（Windows `SendToRecycleBin`），删除与发布都要确认。
- 保存自动落盘（800ms 防抖），`Ctrl+S` 仍可用。
- 发布前先确认：列出 `git status` 里 posts 目录的待提交文件与最近 8 次提交，确认才跑 `publish-post`。
- 列表按修改时间倒序、草稿徽标、按文件名过滤。
- 「润色」按钮：正文按 Humanizer-zh 规则润色，front matter 不动，结果进编辑器、可撤销；模型走面板所选路由。不设输入、输出、等待时间上限：长文按空行（避开围栏与公式块）切成约 6000 字一段，逐段调用后拼回；某段仍被模型截断（`finish=length`）就二分重试，切到句子边界，仍无法再切才拒绝。
- 验收：改一个标题 → 文件名与 `title` 一致；发布确认面板能看到待提交清单。

## 不做（避免范围膨胀）

- 不接模型起标题：标题取文件名，M4 只补 front matter 字段。
- 不做实时真主题预览（UnoCSS + 字体子集要过构建，`astro dev` 下样式不可信）。
- 不把对话搬进右栏，不改宿主区域顺序。
- 不做图片上传、站内互链、abbrlink 解析（未提出）。
- 不做发布回滚（Git 历史可手工处理）。

## 工程约定

- 源码在 `client.src.js` 与 `src/markdown-live.js`，产物为提交进仓库的 `client.js`（esbuild IIFE 打包，`react` 由宿主注入为 `require` 参数）。改源码后跑 `pnpm build`（`node tools/build-client.mjs`）。
- 验证门：`pnpm check`（`node tools/check-client.mjs`）——打包、在 vm 里求值确认返回 `inject` 与 `apply`、用假 React 挂载页面、断言实时渲染规则与块级 widget。`node --check` 不算通过。
- 命名、清单、`files` 字段、locale、图标按 `dsh-doc/references/host-plugin.md` 与技能 `plugin-write`；发布流程按技能 `plugin-release`。
- git 身份用 `WhatCannotBeSaid` 与 `126911675+WhatCannotBeSaid@users.noreply.github.com`；仓库与文档不得出现私人邮箱、本机用户名、绝对路径以外的机器特征。
- 未说推就不推。推到 GitHub 与 npm 时一次推齐，README 英先中后。
