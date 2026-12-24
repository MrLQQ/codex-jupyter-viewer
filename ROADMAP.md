# Roadmap · 开发路线

**v1.1.0** · [One-prompt installation](README.md#one-prompt-installation), [manual installation](README.md#install-v110) and [changelog](CHANGELOG.md).

**v1.1.0** · [一句话安装](README.zh-CN.md#一句话安装)、[手动安装](README.zh-CN.md#安装-v110)及[更新日志](CHANGELOG.md)。

## 1.1.0 · Selection actions / 选区操作

[Add to chat](README.md#ask-codex) attaches a quote to the draft. [Edit](README.md#edit-a-selection-with-codex) sends a separate request using the current chat’s permissions. Check changes in the original tab.

[添加到对话](README.zh-CN.md#向-codex-提问)将引用加入草稿。[编辑](README.zh-CN.md#用-codex-修改选区)沿用当前会话权限，单独发送请求。可在原标签核对改动。

## [1.0.0 · Installation, recovery and support / 安装、恢复与支持](docs/plans/v1.0.0.md)

Follow the [illustrated walkthrough](docs/walkthrough.md#english) and [privacy guide](PRIVACY.md#english). Check the [release notes](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.0.0) for desktop results. Windows is experimental.

请参阅[操作图解](docs/walkthrough.md#中文)、[隐私与清理](PRIVACY.md#中文)和[本版发行说明](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.0.0)中的桌面实测范围。Windows 仍为实验性支持。

## [0.9.1 · Long notebooks and stopping execution / 长文档与停止运行](docs/plans/v0.9.1.md)

Reuse unchanged previews while typing. Stop cancels pending cells and requests an interrupt for submitted code. Windows remains experimental. Desktop checks are separate from CI. / 输入时复用未变化的预览。停止时取消未提交的代码，对已提交的代码请求中断。Windows 保持实验性支持，桌面实测与 CI 分开记录。

## [0.9.0 · Review changes by cell / 按单元格审阅修改](docs/plans/v0.9.0.md)

Compare edits with disk and the last save, choose whole cells and apply to the editor. Undo keeps the latest disk baseline. Save manually after review. / 对照上次保存、本地编辑和磁盘版本，整格取舍并应用到编辑器。撤销保留最新磁盘基准，核对后手动保存。

## [0.8.2 · Variables and tables / 查看变量和数据表](docs/plans/v0.8.2.md)

Open the list in an idle kernel, then select one value for a read-only preview. Execution and restart invalidate old results. / 在空闲内核中打开列表，选中一项后查看有限的只读预览。执行和重启会使旧结果失效。

## [0.8.1 · Python environments / Python 运行环境](docs/plans/v0.8.1.md)

Review a trusted interpreter or approve a dedicated environment. Confirm a switch and the first run separately. / 核对可信解释器，或经确认准备专用环境。切换和首次运行分别确认。

## [0.8.0 · Ask Codex / 向 Codex 提问](docs/plans/v0.8.0.md)

Review one cell’s current source, including unsaved edits, or a single error summary. Edit or remove the reference locally, copy the preview and paste it into Codex yourself. This action sends no messages, writes no chat drafts and runs no cells.

在本地预览一格当前源码（含未保存修改）或一条报错摘要。可编辑或移除引用，复制后自行粘贴到 Codex。提问不发送消息、不写对话草稿、不执行单元格。

Independent checks passed in Chrome with a simulated host and clipboard. The desktop app, system clipboard and input methods remain unverified for this feature. / 独立验收在真实 Chrome、模拟宿主和替身剪贴板下通过。提问功能尚未在真实桌面端、系统剪贴板及输入法下验证。

## 0.7.2 · First install / 首次安装

- The public v0.7.2 package passed installation and repeat verification in an isolated profile. The full one-prompt flow in a fresh desktop chat remains unverified. / v0.7.2 公开包已通过隔离配置首装和同版复验，全新桌面对话的一句话流程仍待验证。
- In the [desktop check](docs/plans/v0.7.2.md), the remote marketplace query timed out after 60 seconds for an unknown reason. Incomplete checks stop installation. Preview and interaction passed after manual installation and file approval. / [桌面实测](docs/plans/v0.7.2.md)中远程市场全量查询在 60 秒后超时，原因未定。预检不完整时停止安装。手动安装并确认文件权限后，预览与交互通过。
- Use a short prompt, a versioned installation guide and a tested installer. Reuse a compatible Node.js runtime or ask before downloading a private copy. / 采用短提示词、与发行版配套的安装指南和可测试的安装程序。优先复用现有 Node.js，缺失时经确认再下载插件专用版本。
- Check the host, runtime and existing installation before making changes. Verify the release archive. Leave other plugin sources, notebooks and Python environments untouched. / 先检查宿主、运行环境及已有安装，校验发布包，保留其他安装来源、笔记本和 Python 环境。
- Verify the installed version, enabled state and `.ipynb` handler. Ask Codex to open a copy of [Weekly orders](examples/weekly-orders.ipynb) without running code. If desktop confirmation is pending, show the next action. / 检查已安装版本、启用状态和文件入口。请求 Codex 打开[每周订单](examples/weekly-orders.ipynb)副本验证预览，不运行代码。桌面验证尚未完成时给出下一步。
- Keep manual installation available. Test a second run, a conflicting installation, a failed download and a checksum mismatch. / 保留手动安装，测试重复执行、来源冲突、下载失败与校验不符。

## Release checks / 发布验收

Link each approved milestone to its brief in `docs/plans/`. Record changes to scope and acceptance criteria in that brief. Update both READMEs and the changelog on release. Report automated checks and desktop tests separately. Intel Mac verification is outside the 1.0 release criteria.

每次确认版本计划时，在这里链接 `docs/plans/` 下对应的任务书。范围或验收标准变更时同步更新任务书并记录原因。发布时同步中英文 README 与更新日志，分开标注自动化测试和真实桌面验收。Intel Mac 不列为 1.0 发布条件。

## Earlier milestones and desktop checks / 已发布版本与桌面验收

## 0.4 · Portability / 跨平台

- Kept the macOS launcher and added a local marketplace with a fixed Node.js path. Checks cover spaces and Unicode paths, environment discovery, kernel shutdown and preview without Python.
- 保留 macOS 启动方式，支持指定 Node.js 路径的本地市场。测试覆盖空格与中文路径、环境发现、内核回收及无 Python 预览。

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

Versioned ZIPs and SHA-256 files are available. See the [compatibility notes](README.md) and [15-second walkthrough](docs/walkthrough.md#english). / 已提供带校验值的发行包，另见[兼容表](README.zh-CN.md)和[操作演示](docs/walkthrough.md#中文)。
