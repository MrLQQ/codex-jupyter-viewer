# Changelog · 更新日志

## v1.1.0

- Select code, rendered Markdown or text output and choose **Add to chat**. On supported hosts, ✓ adds a draft attachment and closes the confirmation after the addition is verified. A local copy option is available when attachments cannot be added safely.
- 选中代码、Markdown 可见文字或纯文本输出，点「添加到对话」。在支持的宿主上，✓ 将引用加入草稿附件，确认添加成功后自动关闭确认窗。无法安全添加时可自行复制。
- [Edit a selection](README.md#edit-a-selection-with-codex) sends a separate request with ↑ after you check the local target and opt in to sharing its path. Codex can change more than the selection. Check the notebook in the original tab and review unexpected changes.
- [编辑选区](README.zh-CN.md#用-codex-修改选区)时，核对本机目标并勾选仅本次发送路径后，↑ 会立即发起独立请求。Codex 可能改动选区外内容。可在原标签核对这本 Notebook，并审阅意外改动。

## v1.0.0

- Each full read-only plugin catalog query can take up to four minutes. Installation and recovery may query it several times. The [preflight guide](docs/install.md#2-只读预检) explains how to verify an unrelated host-managed market when its source field is absent.
- 完整只读插件目录查询每次最多等待 4 分钟，安装和恢复可能多次查询。[预检指南](docs/install.md#2-只读预检)补充了无关的宿主受管市场省略来源字段时的核实方法。
- Follow the [installation guide](docs/install.md) and [Weekly orders walkthrough](docs/walkthrough.md#english) to verify a local copy, run trusted code and recover edits.
- 按[安装指南](docs/install.md)和[每周订单图解](docs/walkthrough.md#中文)核对本地副本、运行可信代码并恢复编辑。
- The ZIP includes bilingual [privacy and cleanup instructions](PRIVACY.md#english), [security guidance](SECURITY.md#english), [contribution instructions](CONTRIBUTING.md#english) and [third-party notices](plugin/dist/THIRD_PARTY_NOTICES.txt).
- 发行包提供双语[隐私与清理说明](PRIVACY.md#中文)、[安全反馈指南](SECURITY.md#中文)、[贡献说明](CONTRIBUTING.md#中文)及[第三方声明](plugin/dist/THIRD_PARTY_NOTICES.txt)。
- Windows support remains experimental. See the [release notes](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.0.0) for desktop verification. / Windows 仍为实验性支持。桌面实测范围见[发行说明](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.0.0)。

## v0.9.1

- Typing in long notebooks reuses syntax highlighting and static outputs for unchanged cells. See the [500-cell measurements](docs/plans/v0.9.1.md).
- 编辑长文档时复用未变化单元格的语法高亮和静态输出。见 [500 格样本实测](docs/plans/v0.9.1.md)。
- In v0.9.0 the first cell could run even after Stop during startup. Stop now cancels unsent code and requests an interrupt for submitted code. Before retrying, check how many cells finished or never ran. An interrupt cannot undo effects of code that already ran.
- 在 v0.9.0 中，内核启动时即使点击「停止」，首格仍可能运行。现在取消尚未提交的代码，对已提交的代码请求中断。请核对已完成和未运行的格数再重试。中断无法撤销已执行代码的副作用。
- After cancelling the first run before dispatch, you can switch Python environments without running a cell or shutting down the session. A pending switch expires if a new job starts.
- 在首次提交前取消运行后，可直接切换 Python 环境，无需先运行单元格或关闭会话。若有新任务启动，此前待确认的切换请求会失效。
- Returning to the variable list and quickly choosing again no longer lets an earlier request interrupt the new preview.
- 从变量预览返回列表后快速重新选择，迟到的旧请求不会再打断新预览。
- Windows remains experimental. The upgrade test uses native file locking with a simulated CLI. Native desktop installation, opening, saving and recovery remain unverified.
- Windows 仍为实验性支持。升级用例使用原生文件锁和模拟 CLI，原生桌面的安装、打开、保存和恢复尚未实测。

## v0.9.0

- **Confirm draft deletion** now requires a separate action with **Cancel** focused first. In v0.8.2, holding Enter or double-clicking **Delete draft** could delete the selected draft. The English prompt incorrectly said **Delete cell**. Back up important drafts first and press Esc after previewing.
- 「确认删除草稿」现在需要单独操作，默认聚焦「取消」。v0.8.2 中长按 Enter 或双击「删除草稿」可能误删选中的草稿，英文确认按钮还误写为「Delete cell」。请先备份重要草稿，预览后按 Esc 退出。

- Review your edits and the disk version against the last save. Choose whole cells, check affected outputs and attachments, then apply to the editor. Undo keeps the latest version check. Save manually and turn autosave back on when ready.
- 以上次保存为基准审阅本地与磁盘改动。整格选择，核对受影响的输出和附件，再应用到编辑器。撤销保留最新版本校验。请手动保存，需要时重新开启自动保存。
- Block unsafe merges and writes when cell matches are ambiguous, access is lost or a version ID is reused for different contents. Keep local drafts intact. The precision-only draft viewer still requires a valid host grant and version.
- 单元格对应有歧义、权限失效或同一版本标识对应不同内容时，阻止不安全的合并和写入，保留已有草稿。数字精度保护下的只读草稿入口仍须有效的宿主授权及版本。
- Review, apply and the next manual save verify the same file identity and single representation used when opening the notebook. A failed reload preserves existing drafts and keeps unsaved edits available to copy in the current tab.
- 审阅、应用及随后手动保存前，按打开文件时的规则核对文件身份和唯一正文。重载失败时保留已有草稿，未入稿的编辑仍可在当前页复制。

## v0.8.2

- Preserve unchanged JSON numbers during manual saves, autosaves and draft recovery. Block unsafe writes on incompatible hosts. v0.8.1 could round unrelated values. Lost digits require a trusted backup or version history.
- 手动保存、自动保存和草稿写入与恢复均保留未修改的 JSON 数字原文。宿主无法无损保存时阻止相关写入。v0.8.1 可能舍入未编辑的数字，已丢失的精度只能从可信备份或历史版本中找回。
- When precision protection alone makes a file read-only, you can still view and copy its existing local drafts. Restore, delete and save remain unavailable.
- 仅因数字精度保护而只读时，仍可查看并复制当前文件的本机草稿原文。恢复、删除和保存保持关闭。

- [Inspect variables](README.md#inspect-variables) in an idle local kernel. Open the list for names and types, then select a scalar or a pandas DataFrame for a limited, read-only preview. Queries leave execution counts and history intact.
- 在空闲的本机内核中[查看变量](README.zh-CN.md#查看变量)。先列出名称和类型，选中后才显示标量或 pandas 数据表的有限只读预览。查询保留执行编号和历史。
- Expired or replaced references require a refresh. A separate message explains when a scalar exceeds the 1 MiB budget for the list. Other entries remain available. Each complete response is limited to 64 KiB.
- 引用过期或同名对象被替换后需刷新并重新选择。标量超出本批 1 MiB 保留预算时单独提示，仍可查看其他可用项。每次完整响应最多 64 KiB。

## v0.8.1

- [Choose Python](README.md#run-python-locally) from the kernel status or first run. Review an absolute path and its target before starting the interpreter. Reading and editing still work without Python.
- 从内核状态或首次运行窗口[选择 Python](README.zh-CN.md#在本机运行-python)。支持手动指定路径，启动前显示来源和链接目标。没有可用解释器时仍可阅读和编辑。
- Imports from `__main__` no longer block environment checks. Missing or unverified application modules produce warnings.
- 修复导入 `__main__` 导致环境检查失败的问题。业务模块缺失或无法确认时分别提示。
- Approve a dedicated environment to install missing kernel packages from PyPI using wheels only. A temporary kernel verifies the environment without running cells. Switching and the first run each require confirmation.
- 缺少内核包时，可单独授权创建专用环境。仅从官方 PyPI 安装预编译包及必要依赖。临时内核验证不执行单元格，切换与首次运行分别确认。
- Cancelled or failed setup preserves non-empty directories to protect unrelated files. Incomplete environments remain unavailable. Approving a retry uses a new directory.
- 取消、失败或中断后保留非空目录，保护其中的其他文件。未完成的环境不可用，重新授权后在新目录重试。
- [Developer checks](docs/plans/v0.8.1.md#交接记录) used isolated profiles on Apple Silicon. Windows and Ubuntu checks and desktop verification are tracked separately.
- [开发自测](docs/plans/v0.8.1.md#交接记录)使用 Apple 芯片 Mac 的隔离配置。Windows、Ubuntu 和真实桌面验证单独记录。

## v0.8.0

- [Ask Codex](README.md#ask-codex) lets you review one cell’s current source or one short error summary. Edit or remove the reference, copy the visible preview and paste it into Codex yourself. The viewer does not write to chat, send messages, run cells or save the notebook when preparing a question.
- [向 Codex 提问](README.zh-CN.md#向-codex-提问)可引用一个单元格的当前源码或一条精简报错。编辑或移除引用后，复制预览文本并自行粘贴到 Codex。准备问题不会写入对话草稿、发送消息、执行单元格或保存 Notebook。
- Changed references require review. If clipboard access fails or times out, the preview remains selectable for manual copying.
- 引用来源变化时需要重新核对。剪贴板不可用或复制超时时，可选中预览文本手动复制。
- [Independent checks](docs/plans/v0.8.0.md#交接记录) passed in Chrome with a simulated host and clipboard across 11 scenarios and 29 preview comparisons. Desktop integration, the system clipboard and input methods remain unverified for Ask Codex.
- [独立验收](docs/plans/v0.8.0.md#交接记录)在真实 Chrome、模拟宿主和替身剪贴板下通过，覆盖 11 个场景、29 次预览核对。提问功能的桌面集成、系统剪贴板和真实输入法尚未验证。

## v0.7.2

- Added a versioned Agent guide and a local installer for verified release ZIPs. It checks existing sources, reuses Node.js 22+ and verifies repeat installs in place. An approved upgrade attempts rollback on a confirmed service failure. Inconclusive checks leave the installation in place.
- 新增与版本配套的 Agent 安装指南和本地安装程序。安装前核对来源与发行包，复用 Node.js 22+，同版只验证。经确认的升级如遇明确的服务故障会尝试恢复旧版。无法验证服务时保留当前安装。
- Separate checks cover the archive, active installation and MCP file entrypoint. The Agent asks Codex to open a copy of Weekly orders and reports desktop results separately. Codex may ask for file access. If the built-in preview opens, select Jupyter Viewer separately from the Open menu. No Python setup or cell execution is required.
- 分开检查发行包、当前安装和 MCP 文件入口。Agent 请求 Codex 打开每周订单副本，单独报告桌面实测结果。Codex 可能要求用户确认是否允许插件打开文件。若显示内置预览，还需从「打开」菜单选择 Jupyter Viewer。安装过程无需配置 Python 或执行单元格。
- The [installation guide](docs/install.md) covers stale desktop sessions after an upgrade and how to verify the loaded version after restarting the app.
- [安装指南](docs/install.md)补充了升级后桌面仍使用旧服务时的处理方法，以及重启后核对实际加载版本的步骤。
- In a [desktop check](docs/plans/v0.7.2.md), the full remote marketplace query timed out after 60 seconds. The cause is unknown. Incomplete checks stop installation to protect existing sources. Preview and interaction passed after manual installation and user confirmation. The public package passed installation and repeat verification in an isolated profile. The one-prompt flow in a fresh desktop chat remains unverified.
- [桌面实测](docs/plans/v0.7.2.md)中，远程市场全量查询在 60 秒后超时，原因未定。预检不完整时停止安装，保留原有来源。手动安装并由用户确认文件权限后，预览与交互通过。公开包已通过隔离配置首装和同版复验，全新桌面对话的一句话流程仍待验证。

## v0.7.1 · 2026-12-19

- The outline now docks on the left or floats when space is limited. Fold sections, follow the current heading as you scroll, and jump to a heading with a two-second blue highlight. The sidebar respects reduced motion.
- 目录改为左侧边栏，空间不足时浮动显示。支持折叠章节、滚动跟随和精确跳转。跳转后目标标题整行蓝色高亮约两秒，动效适配系统的「减少动态效果」设置。
- The plugin runtime matches the desktop-tested v0.7.1-beta.1 except for the version number. / 插件运行文件与通过桌面验收的 v0.7.1-beta.1 相比仅更新版本号。

## v0.7.0 · 2026-12-19

- Search across cells and text outputs, replace matches in source with one-step undo, and get automatic Python suggestions as you type. The plugin runtime matches v0.7.0-beta.2 except for its version.
- 支持跨单元格查找源码和文本输出、替换源码并整批撤销。输入 Python 时自动提示候选。插件运行文件与 v0.7.0-beta.2 相比仅更新版本号。

## [v0.7.0-beta.2](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.7.0-beta.2)

- Python suggestions now appear as you type and narrow by prefix. Tab accepts, Esc dismisses and Enter inserts a newline. The completion button has been removed.
- Python 代码格随输入自动显示候选，按前缀筛选。Tab 接受，Esc 收起，回车换行。移除手动补全按钮。

## [v0.7.0-beta.1](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.7.0-beta.1)

- Search cell sources and text outputs, select individual matches in the editor and replace source text with one-step undo. Python completion works offline without starting a kernel.
- 支持跨单元格搜索源码和文本输出、定位编辑、单次或批量替换，整批操作可一步撤销。按需 Python 补全在本地完成，不启动内核。

## v0.6.0 · 2026-12-16

- Brings the 0.5 and 0.6 previews together in a stable release. Manual save remains the default. The runtime changes only its version from v0.6.0-beta.1.
- 正式版整合下方两个预览阶段的编辑、导航和执行功能。默认手动保存。与通过桌面验收的 v0.6.0-beta.1 相比，运行文件仅更新版本号。

## [v0.6.0-beta.1](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.6.0-beta.1)

- Find Markdown headings in the outline, cut or copy cells, and undo clearing outputs. Select a local Python environment, check imports on request, and run a range of cells with timings.
- 在目录中搜索 Markdown 标题，剪切、复制单元格，清空输出后可撤销。支持选择本机 Python 环境、按需检查依赖、分段运行和查看单格耗时。
- Try [Weekly orders](examples/weekly-orders.ipynb) without Python. See the [walkthrough](docs/walkthrough.gif) for editing, running and saving.
- 无需 Python 即可预览[每周订单](examples/weekly-orders.ipynb)。[操作演示](docs/walkthrough.gif)展示了编辑、运行和保存。

## [v0.5.0-beta.2](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.5.0-beta.2)

- The 0.5 previews added English and Chinese controls, cell shortcuts, faster rendering for long notebooks, optional local drafts and autosave. Manual save remains the default.
- 0.5 系列预览版支持中英文切换、单元格快捷键和长文档渲染优化。本机草稿和自动保存需单独开启，默认手动保存。

## [v0.4.0](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.4.0)

- Added a local installer that records the Node.js path, expanded Python discovery and introduced automated checks on macOS, Windows and Linux.
- 新增可记录 Node.js 路径的本地安装工具，扩展 Python 环境发现，增加 macOS、Windows 和 Linux 自动化检查。

## [v0.3.1](https://github.com/MrLQQ/codex-jupyter-viewer/tree/v0.3.1)

- Open, edit and save notebooks in Codex. Run trusted cells with an optional local Python kernel.
- 在 Codex 中预览、编辑和保存 Notebook，可选用本机 Python 内核运行可信代码。
