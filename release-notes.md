## Custom Pandoc Reference 1.4.0

**[下载桌面端安装包（ZIP）](https://github.com/12qweas/obsidian-pandoc-reference-list/releases/download/1.4.0/Custom-obsidian-pandoc-reference-1.4.0.zip)**，已包含编译好的插件，无需自行构建。

1. 解压后，将 `Custom-obsidian-pandoc-reference` 文件夹复制到笔记仓库的 `.obsidian/plugins/` 下。
2. 确认 `main.js`、`manifest.json` 和 `styles.css` 直接位于该文件夹内，避免多套一层目录。
3. 重新打开 Obsidian，进入 **设置 → 第三方插件**，启用 **Custom Pandoc Reference**。

升级时先停用插件，再替换上述三个文件，保留原有的 `data.json`，然后重新启用。GitHub 自动生成的 `Source code (zip)` 不含编译好的插件。

### 本版更新

- 图表导航按笔记中的出现顺序列出图片和表格。实时预览和阅读视图使用相同的编号，支持点击或按 Enter 跳到定义。
- 图表补全支持按 ID 或中文标题搜索。检查缺失、重复和未引用的图表时，插件会跳过 YAML 属性、代码块和行内代码。
- 编辑长笔记时，普通的单行修改只重新解析改动行的图表标记。文献排版和补全会复用已有索引，减少重复处理。
- 修复切换笔记和分屏时引用显示错位的问题。单篇笔记可以优先使用自己的文献库，Zotero 暂时不可用时会尝试读取已有缓存。
- 补充简体中文界面、[详细使用说明](https://github.com/12qweas/obsidian-pandoc-reference-list/blob/main/README.md)和[示例笔记与文献库](https://github.com/12qweas/obsidian-pandoc-reference-list/tree/main/examples)。

仅使用图表功能无需配置 Pandoc 或 Zotero。文献补全默认关闭，可在 **文献库 → 显示引用键建议** 中开启。
