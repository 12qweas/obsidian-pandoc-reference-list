---
bibliography: references.json
lang: zh-CN
---

# 试用图表和文献引用

把这篇笔记和 `references.json` 放在同一个文件夹里，在 Obsidian 桌面端启用 Custom Pandoc Reference。切到阅读视图，或在实时预览中将光标移出引用标记。

## 从正文跳到图表

图表引用的显示效果见 (@fig:preview)，常用命令见 (@tbl:commands)。点击这两个编号，可以分别跳到下方的图片和表题。

![图表引用预览](https://github.com/user-attachments/assets/03c8dff7-d14e-4560-8d78-92fb3cd2fc34){#fig:preview}

| 命令 | 用途 |
| --- | --- |
| 打开图表导航 | 查看本篇笔记的图片和表格 |
| 插入图片 ID（时间戳） | 在光标处插入一个图片标记 |
| 显示参考文献列表 | 查看本篇笔记引用的文献 |

: 常用命令 {#tbl:commands}

## 查看参考文献

本插件的使用说明见 [@customRef]。上游项目介绍了文献列表的用法 [@upstream]。

执行 **显示参考文献列表**，默认 APA 样式下应看到两个项目的记录。首次读取样式、语言文件和示例图片需要联网。

## 动手试试

1. 执行 **打开图表导航**。默认设置下，列表中应有「图1 图表引用预览」和「表1 常用命令」。
2. 在空行输入 `@tbl:常用`，选中候选项并按 Enter。移开光标后，新插入的引用应显示为「(表1)」。
3. 将正文中的 `(@fig:preview)` 改成 `(@fig:missing)`。移开光标后应看到「(图?)」。改回原来的 ID，编号即可恢复。
4. 将 `[@customRef; @upstream]` 复制到正文的空行中，观察多条引用如何排版。参考文献列表仍应只有两条记录。
