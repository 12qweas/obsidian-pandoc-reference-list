# Custom Pandoc Reference

**[下载 1.4.0 安装包（ZIP）](https://github.com/12qweas/obsidian-pandoc-reference-list/releases/download/1.4.0/Custom-obsidian-pandoc-reference-1.4.0.zip)** · [查看发布说明](https://github.com/12qweas/obsidian-pandoc-reference-list/releases/tag/1.4.0) · [试用示例](#配套示例笔记)

在 Obsidian 桌面端写作时，用稳定的 ID 引用图片和表格，用 Pandoc 引用键管理文献。调整段落顺序后，图号和表号会随定义位置更新。实时预览和阅读视图都能显示编号，Markdown 源文件保留原来的标记。

[安装与升级](#安装与升级) · [快速体验](#快速体验) · [图表引用](#图表引用) · [文献库配置](#文献库配置) · [文献引用](#文献引用) · [命令与设置](#命令与设置) · [常见问题](#常见问题) · [从源码构建](#从源码构建)

| 想做什么 | 需要准备什么 | 从哪里开始 |
| --- | --- | --- |
| 给图片和表格编号、在正文中跳转 | 仅需本插件 | [复制图表示例](#快速体验) |
| 试用文内引用和参考文献侧栏 | 一份 CSL JSON 文件 | [打开配套示例](#配套示例笔记) |
| 沿用已有的 BibTeX 文献库 | `.bib` 文件和本机 Pandoc | [配置本地文件](#本地文件) |
| 直接使用 Zotero 条目 | 本机 Zotero 和 Better BibTeX | [连接 Zotero](#连接-zotero) |

图表编号的范围是**当前笔记**。插件负责在 Obsidian 中预览、检查和导航，不会把显示出来的编号写回正文，也不提供一键导出 Word 或 PDF 的命令。

## 安装与升级

适用于 **Obsidian 桌面端**。安装包已编译好，无需安装 Node.js 或运行构建命令。只用图表功能也无需配置 Pandoc 或 Zotero。

1. [下载 Custom-obsidian-pandoc-reference-1.4.0.zip](https://github.com/12qweas/obsidian-pandoc-reference-list/releases/download/1.4.0/Custom-obsidian-pandoc-reference-1.4.0.zip) 并解压。找到直接包含 `main.js`、`manifest.json` 和 `styles.css` 的 `Custom-obsidian-pandoc-reference` 文件夹。
2. 将这个文件夹整个复制到目标仓库的 `.obsidian/plugins/` 下。如果没有 `plugins` 文件夹就新建一个。如果更改过配置目录，请将 `.obsidian` 换成实际目录名。
3. 对照下方目录结构，确认插件目录内直接放着三个文件。部分解压工具会多建一层带版本号的文件夹，复制时请跳过这一层。
4. 重新打开 Obsidian，在 **设置 → 第三方插件** 中允许使用第三方插件，找到并启用 **Custom Pandoc Reference**。打开一篇 Markdown 笔记，状态栏应出现 `@` 图标。可用[快速体验](#快速体验)核对编号和跳转效果。

```text
你的仓库/
└── .obsidian/
    └── plugins/
        └── Custom-obsidian-pandoc-reference/
            ├── main.js
            ├── manifest.json
            └── styles.css
```

**升级时**先停用插件，用新版本的三个同名文件替换旧文件，再重新启用。保留已有的 `data.json`，其中保存了文献库路径、图表样式等个人设置。

也可以在 [Releases](https://github.com/12qweas/obsidian-pandoc-reference-list/releases) 的 **Assets** 中分别下载同一版本的三个文件，手动放进上面的插件目录。GitHub 自动生成的 `Source code (zip)` 只含源码，不含编译好的 `main.js`。

## 快速体验

新建一篇空白笔记，将下面的内容复制到正文。把 `images/map.png` 换成仓库中能正常显示的图片路径。手边没有图片时，可以只复制表格和表格引用来验证编号。

```markdown
研究区位置见 (@fig:map)，样品代号见 (@tbl:samples)。

![研究区位置](images/map.png){#fig:map width=14cm}

| 样品代号 | 备注 |
| --- | --- |
| A | 示例行 |

: 样品代号 {#tbl:samples}
```

切换到**实时预览**，将光标移到标记之外，或直接切换到**阅读视图**。使用默认设置时，可以按下面三步检查效果。

1. 正文显示为「研究区位置见 (图1)，样品代号见 (表1)。」图片下方显示「图1 研究区位置」，表题显示「表1 样品代号」。
2. 点击正文中的 `(图1)` 或 `(表1)`，视图滚动到对应的定义。打开命令面板，执行 **打开图表导航**，右侧也会列出这两项。
3. 在原图上方插入另一张带有不同 ID 的图。原图和引用会一起变成「图2」，表格仍是「表1」。

<details>
<summary>查看图题与正文引用效果截图</summary>

![图题居中显示，正文中的图号可点击跳转](https://github.com/user-attachments/assets/03c8dff7-d14e-4560-8d78-92fb3cd2fc34)

</details>

### 配套示例笔记

将 [quickstart.md](examples/quickstart.md) 和 [references.json](examples/references.json) 的原始文件保存到仓库内的**同一文件夹**，保留文件名。在 GitHub 上查看文件时可使用 **Download raw file** 下载。打开 `quickstart.md`，执行 **显示参考文献列表**，应能看到本项目和上游项目两条记录。

示例通过笔记属性指定文献库，不需要更改全局设置，也不需要安装 Pandoc 或 Zotero。示例图片来自上面的 GitHub 截图，首次排版默认样式和语言文件也需要联网。图表编号可以离线使用。

## 图表引用

### 定义图片和表格

在图片链接后紧接 `{#fig:ID}`，插件使用同一行 `![…]` 内的文字作为图题。表格使用标准 Markdown 表格，在表格和表题之间留一空行，表题单独写成 `: 标题 {#tbl:ID}`。建议使用纯文本表题，避免链接或加粗把标记分割成多段。

| 用途 | Markdown 写法 | 默认显示效果 |
| --- | --- | --- |
| 图片定义 | `![研究区位置](map.png){#fig:map}` | 图1 研究区位置 |
| 表格定义 | `: 样品代号 {#tbl:samples}` | 表1 样品代号 |
| 引用图片 | `(@fig:map)` 或 `（@fig:map）` | (图1) |
| 引用表格 | `(@tbl:samples)` | (表1) |
| 指向同一张图的 a 区域 | `(@fig:map a)` | (图1a) |
| 仅保留引用标记 | `@fig:map` | 原文保留，计入引用次数 |

- **ID** 可使用英文字母、数字、下划线和连字符，例如 `site-map_01`。定义和引用的大小写要一致。标题可以用中文。
- **编号** 按定义在当前笔记中的先后顺序生成。图片和表格各自从 1 开始，`fig:map` 和 `tbl:map` 可以同时存在。引用可以写在定义之前。
- **分图** 共用一幅原图时，写一个 `{#fig:map}`，正文分别写 `(@fig:map a)` 和 `(@fig:map b)`。定义也可以自带字母，如 `{#fig:map}a`，此时引用写 `(@fig:map)` 即可。多个独立定义仍各自占用一个编号。
- **附加属性** 可以跟在 ID 之后，如 `{#fig:map width=14cm}`。插件能识别其中的 ID，图片实际尺寸由显示或导出工具决定。

### 补全、导航和校验

- 在正文输入 `@fig` 或 `@tbl` 筛选类型。继续输入 `@fig:map` 可按 ID 搜索，`@fig:研究区` 可按中文图题搜索。选中候选项后按 Enter，默认补齐圆括号。
- 需要快速生成 ID 时，将光标放在图片链接的右圆括号后，执行 **插入图片 ID（时间戳）**。命令会插入 `{#fig:YYYYMMDDHHmm}`，同一分钟内已使用的编号会追加 `-2`、`-3` 等后缀。
- **打开图表导航** 会按正文顺序列出图题和表题。点击条目，或让条目获得焦点后按 Enter，即可跳转。分屏写作时，先点一下要查看的笔记。
- 默认开启 **检查图表引用**。把鼠标停在警告标记上可查看原因。笔记开头的 YAML 属性、围栏代码块、行内代码和转义的标记不参与图表编号。

| 看到的提示 | 原因 | 处理方法 |
| --- | --- | --- |
| `(图?)` 或 `(表?)` | 当前笔记中找不到匹配的定义 | 同时核对类型、ID、大小写和圆括号 |
| ID 重复 | 同类图表使用了相同的 ID，正文会跳到第一处定义 | 为后面的定义改名，同时更新指向它的引用 |
| 当前笔记未引用此图表 | 有定义，正文中还没有对应引用 | 在正文补入引用，或在图表设置中关闭校验 |

## 文献库配置

打开 **设置 → Custom Pandoc Reference → 文献库**。文献来源的优先顺序是**当前笔记的 `bibliography` 属性 → 已启用的 Zotero → 全局文献库文件**。想切回全局文件时，先检查当前笔记是否指定了文件，并关闭 **从 Zotero 获取文献**。

### 本地文件

1. 将文献导出为 CSL JSON 或 Pandoc 可转换的文献格式，例如 BibTeX。
2. 在 **文献库文件路径** 中填写文件的绝对路径，或点击文件夹按钮选择文件。例如 Windows 可用 `D:/References/library.json`，macOS 可用 `/Users/yourname/References/library.json`。
3. 对于 `.json`，插件直接读取 CSL JSON 数组，每条记录的字符串 `id` 对应正文中 `@` 后面的引用键。可参考完整的 [references.json](examples/references.json)。普通 Zotero JSON 导出和 CSL JSON 的结构可能不同。
4. 对于 `.bib` 等其他格式，先确保本机已安装 Pandoc。点击 **Pandoc 备用路径** 旁的查找按钮，或手动填写可执行文件的绝对路径，例如 `C:/Program Files/Pandoc/pandoc.exe`。这里填写程序路径，文献库文件路径仍指向 `.bib`。
5. 左键点击状态栏 `@`，选择 **刷新文献库**。在笔记中插入一个库内已有的引用键，打开 **显示参考文献列表** 检查结果。

下面是一条可单独保存为 `library.json` 的最小示例。用 `[@customRef]` 引用它。

```json
[
  {
    "id": "customRef",
    "type": "webpage",
    "title": "Custom Pandoc Reference",
    "URL": "https://github.com/12qweas/obsidian-pandoc-reference-list"
  }
]
```

### 连接 Zotero

1. 在 Zotero 中安装并启用 Better BibTeX，启动 Zotero，确认目标条目已有引用键（Citation Key）。
2. 打开插件的 **文献库** 页，启用 **从 Zotero 获取文献**。默认连接本机端口 `23119`，自定义过端口时填入实际值。
3. 在 **要包含的文献库** 下勾选个人库或所需群组库。如果列表没有出现，确认 Zotero 和 Better BibTeX 已启动，再点 **重试**。
4. 从状态栏 `@` 菜单执行 **刷新文献库**，用一个真实存在的 Better BibTeX 引用键测试。添加条目、修改引用键后也可以用这个命令重新载入。

### 单篇笔记的文献库、样式和语言

将 YAML 属性写在笔记最开头。已有属性区时，在原来的两条 `---` 之间添加字段即可。以下示例假定 `references.json` 与笔记在同一目录。

```markdown
---
bibliography: references.json
lang: zh-CN
---

项目说明见 [@customRef]。
```

| 属性 | 用法 |
| --- | --- |
| `bibliography` | 只接受一个文件路径字符串。相对路径优先从笔记所在目录查找，也可使用仓库根目录相对路径或绝对路径。 |
| `csl` 或 `citation-style` | 指定本地 CSL 文件的绝对路径，如 `csl: "D:/Styles/my-style.csl"`，也可填直接返回 CSL XML 的网址。 |
| `lang` 或 `citation-language` | 使用语言代码，如 `zh-CN`、`en-US`。具体标点和术语仍受所选样式影响。 |

默认使用 APA 样式和 `en-US`。要更改全局样式，在 **文献库 → 引用样式** 中搜索并选择。只想更改一篇笔记时，使用上表中的属性。Windows 路径建议使用正斜杠，避免 YAML 双引号中的反斜杠被当作转义符。

### 缓存与离线使用

默认样式和语言文件首次加载时会从 `raw.githubusercontent.com` 获取，随后缓存在仓库根目录下的 `.pandoc/`。使用本地 CSL 时也可能需要下载语言文件。离线写作前，先联网打开目标笔记，确认所需样式和文献都能正常显示。

Zotero 成功同步后，`.pandoc/zotero-library-<groupId>.json` 中会保存该库的文献数据。连接失败时插件会尝试复用已有缓存，新增或修改的条目需要重新连接后刷新。**公开或同步仓库前，请检查 `.pandoc/`、文献库文件和插件的 `data.json` 是否适合共享。**

## 文献引用

以下示例使用[配套文献库](examples/references.json)中的两个引用键。替换成自己的引用键即可。最终排版由 CSL 样式决定。

| 目的 | 写法 |
| --- | --- |
| 括号式引用 | `[@customRef]` |
| 叙述式引用 | `@customRef` |
| 指定页码的语法 | `[@customRef, p. 12]` |
| 一次引用多条 | `[@customRef; @upstream]` |
| 省略作者 | `[-@customRef]` |
| 引用同名 Obsidian 文献笔记 | `[[@customRef]]`，需开启 **处理链接中的引用** |

中文正文里，建议写成 `说明见 [@customRef]。`。使用裸引用时，在引用键和相邻中文之间留空格，例如 `参见 @customRef 的说明。`，避免文字被并入引用键。

### 输入时补全

在 **文献库** 中打开 **显示引用键建议**，该选项默认关闭。输入 `@` 加至少两个字符，例如 `@cu`，可按引用键或标题检索，最多显示 20 条结果。

- **Enter** 插入 `@customRef`。
- **Ctrl + Enter**（macOS 用 **⌘ + Enter**）插入 `[@customRef]`。
- `@fig:` 和 `@tbl:` 留给图表补全。图表补全独立于文献补全开关。

### 查看、复制和打开原文

- 将鼠标停在引用上可查看格式化的参考文献。默认延迟 400 毫秒，可在 **悬停延迟** 中调整为 0–5000 毫秒。
- 执行 **显示参考文献列表**，右侧列出当前笔记引用的文献。点击条目正文复制单条，点击顶部的 **复制列表** 图标复制全部。
- 存在 `@customRef.md` 或 `customRef.md` 时，条目旁可打开对应文献笔记。使用 Zotero 且返回了条目或 PDF 附件信息时，还会出现相应的打开按钮。

## 命令与设置

按 **Ctrl + P**（macOS 用 **⌘ + P**）打开命令面板，搜索插件名或以下命令名。也可以在 Obsidian 的快捷键设置中为常用命令分配按键。

| 命令 | 操作 | 其他入口 |
| --- | --- | --- |
| 显示参考文献列表 | 打开当前笔记的参考文献侧栏 | 右键点击状态栏 `@` |
| 打开图表导航 | 列出图表并跳到定义 | 左键点击状态栏 `@` → 打开图表导航 |
| 插入图片 ID（时间戳） | 在当前编辑位置插入图片标记 | 在编辑器中执行，选中的文字会被替换 |

左键点击状态栏 `@` 还可打开插件设置或刷新文献库。设置页分为两栏。

- **文献库** 可分别切换实时预览和阅读模式的引用排版，默认均开启。**处理链接中的引用** 和 **悬停显示文献** 默认开启。开启 **隐藏参考文献中的链接** 后，长链接缩为图标。
- **图表** 可分别设置图、表的前缀、编号颜色、正文引用颜色、粗体和上下间距。图片默认蓝色、表格默认橙色，图题默认居中。**跳转到定义**、**自动添加圆括号**、**检查图表引用** 默认开启，警告颜色可以单独设置。

## 常见问题

| 现象 | 建议按顺序检查 |
| --- | --- |
| 插件列表里找不到插件 | 核对目录名，确认三个文件在同一级，尤其是 `main.js`。重新打开仓库并确认第三方插件已启用。 |
| 粘贴示例后一直显示源码 | 只复制代码块内的内容。切换到实时预览并移开光标，或用阅读视图查看。编辑标记时显示源码是正常现象。 |
| 图片无法显示，但有图号 | 先单独验证 `![标题](路径)` 能否显示图片。图表检查只核对 ID，不检查文件是否存在。 |
| 表题未排版或与表格挤在一起 | 表格后留一个空行，表题单独成行，先使用纯文本标题。若主题造成重叠，在图表设置中把对应间距调近 0。 |
| 参考文献列表为空 | 确认当前笔记有有效引用，再核对 `bibliography`、Zotero 开关和全局文件路径。部分注释型 CSL 样式不生成文末列表。 |
| 部分引用未解析 | 核对 CSL JSON 的 `id` 或 Better BibTeX 的引用键。多条引用中有一个键无效时，整组可能无法排版，可分开测试。 |
| 本地 JSON 正确，仍提示文献库刷新失败 | 检查首次加载样式和语言文件时的网络连接。自定义 CSL 网址应直接返回 XML，避免使用 GitHub 的文件预览页。 |
| 使用本地文件时看到「无法连接到 Zotero」 | 如果 **从 Zotero 获取文献** 已关闭，可继续使用本地文件。只有需要同步 Zotero 时才需要连接它。 |
| Zotero 条目没有更新 | 确认笔记未用 `bibliography` 覆盖来源，检查 Better BibTeX、端口和已选文献库，再执行 **刷新文献库**。 |

## 从源码构建

已准备好 Git、Node.js 和 npm 时，在终端执行以下命令。构建会在项目根目录生成 `main.js`。

```sh
git clone https://github.com/12qweas/obsidian-pandoc-reference-list.git
cd obsidian-pandoc-reference-list
npm install
npm run build
```

按[安装与升级](#安装与升级)中的目录结构复制 `main.js`、`manifest.json` 和 `styles.css`。开发时可用 `npm run dev` 监听源码变化。

## 致谢

本项目基于 [mgmeyers/obsidian-pandoc-reference-list](https://github.com/mgmeyers/obsidian-pandoc-reference-list) 开发。许可证见 [LICENSE.md](LICENSE.md)。
