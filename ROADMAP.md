# Roadmap · 开发路线

## 0.4 · Portability / 跨平台

- Keep the macOS launcher. Test a local marketplace pinned to Node.js with spaces and Unicode paths.
- Verify environment discovery, kernel shutdown and preview without Python. Test on native Windows and Intel Mac desktops before claiming full support.
- 保留 macOS 原有启动方式。验证跨平台本地安装、中文路径、环境发现、内核回收与无 Python 预览。Windows 和 Intel Mac 桌面体验仍需实机验证。

## 0.5 · Editing / 编辑体验

- **Beta 1** · English and Chinese UI, keyboard navigation and cell commands. / 中英文界面、键盘导航与单元格操作。
- **Beta 2** · Optional local drafts and autosave, conflict detection and long-notebook profiling. Manual saves remain the default. / 可选本机草稿与自动保存、外部冲突检测、长文档性能测试，默认手动保存。

## 0.6 · Navigation and execution / 导航与执行

- **Beta 1** · Search Markdown headings, copy or move cells, clear outputs, select Python, check imports on demand, run ranges and see per-cell timings. / 标题检索与跳转、单元格剪贴、输出清理、Python 环境选择与按需依赖检查、分段运行和单格计时。

Apple Silicon desktop acceptance passed on v0.6.0-beta.1. / 预览版已通过 Apple 芯片 Mac 桌面验收。

### Combined desktop check for 0.5 and 0.6 / 两版联合桌面验收

Use disposable copies of the examples below in the Codex desktop panel. / 在 Codex 桌面面板中用以下示例的副本操作。

1. [Weekly orders · 每周订单](examples/weekly-orders.ipynb) — Check the chart, formula and saved result with the kernel off. Toggle language and theme. Search for Saturday in the outline, then copy, paste, cut and undo. / 不启动内核，检查图表、公式和已保存结果。切换语言与主题，在目录搜索 Saturday，练习复制、粘贴、剪切和撤销。
2. Enable only local drafts. Edit a heading, wait for the draft indicator and reopen the same file. Restore, then enable autosave and verify the change after reopening. Try a same-name copy in another folder to check isolation. / 仅开启本机草稿，修改标题，等草稿提示出现后重开文件。恢复草稿，开启自动保存，保存后重开核对。另一个目录的同名文件不应出现该草稿。
3. [Execution demo · 运行验收](tests/运行验收.ipynb) — Check a trusted interpreter. Select the second code cell, run above, then run selected and below. Expect 42, a table and timings. Clear all outputs, undo, save and reopen. Results should persist without timings. / 检查可信解释器。选中第二个代码格，先运行上方，再从当前格运行到末尾。检查 42、表格和耗时。清除全部输出后撤销，保存再打开，应保留结果，耗时不写入文件。

## 0.7 · Search and completion / 查找与补全

- **Beta 1** · Search current sources and text outputs, replace literals in sources, undo in one step and complete Python locally. / 跨格查找源码和文本输出、字面替换、整批撤销和本地 Python 补全。
- **Beta 2** · Automatic Python suggestions, filtered by prefix. / 输入时自动弹出 Python 候选，按前缀筛选。
- **Verified on macOS** · Source replacement preserved the saved output in beta 1. Typing `prin` brought up `print` in beta 2. / macOS 桌面实测确认，第一版替换后保留了已保存的输出，第二版输入 `prin` 后自动出现 `print`。
- **Desktop check** · On a copy of [Weekly orders](examples/weekly-orders.ipynb), find `Saturday` (5 hits), replace all (4 in sources) and undo. With Python off, type `pri` in a code cell and press Tab to accept the automatic `print` suggestion. / 在每周订单副本中查找 `Saturday`（5 处），全部替换（仅 4 处源码），撤销。保持内核关闭，在代码格输入 `pri`，应自动弹出 `print`，按 Tab 接受。

## 0.7.1 · Outline sidebar / 左侧目录

- **Beta 1** · Check docking and floating by resizing the panel and file tree. Fold a section, search for a nested heading and jump to it twice. Only that heading should briefly light up. Scroll to check the active entry. / 调整面板和文件树宽度，检查固定与浮动切换。折叠章节，搜索下级标题并连续跳转两次，检查只有目标标题短暂高亮。滚动正文，核对目录当前项。
- **Verified on macOS** · v0.7.1-beta.1 passed acceptance in the Codex desktop app. / v0.7.1-beta.1 已通过 macOS 上的 Codex 桌面验收。

## 0.8–0.9 · Planned / 后续计划

- **0.8** · Python environments, variables and execution controls. / Python 环境管理、变量查看与运行交互。
- **0.9** · Performance, compatibility and installation. / 性能、兼容性与安装体验。

## 1.0 · Distribution / 稳定发布

- **Preview** · Versioned ZIP and SHA-256, [compatibility notes](README.md), [15-second walkthrough](docs/walkthrough.gif) and local CLI tests for switching versions and uninstalling. / 预览版提供带校验值的 ZIP、[兼容表](README.zh-CN.md)、[15 秒演示](docs/walkthrough.gif)和本机 CLI 版本切换及卸载测试。
- **Pending** · Test installation, rollback and removal on Intel Mac and Windows desktops. / 在 Intel Mac 和 Windows 桌面实测安装、回退与卸载。
