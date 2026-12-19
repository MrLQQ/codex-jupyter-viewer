# Codex 的 Jupyter 查看器

[English](README.md) · **简体中文** · [下载示例](examples/weekly-orders.ipynb) · [开发路线](ROADMAP.md) · [更新日志](CHANGELOG.md)

在 Codex 桌面端的对话旁边直接打开、编辑和保存 Jupyter Notebook（`.ipynb`）。读长篇教程时，可以沿着左侧目录跳转，查看已保存的图表和公式，也可以在本机运行可信的 Python 代码。这款独立社区插件不会修改 Codex 应用本体。

**一句话安装最新公开稳定版** · 在 Codex 桌面端新建本地对话，复制并发送下面这句话。

```text
请按 https://github.com/MrLQQ/codex-jupyter-viewer 的安装指南，在本机安装并验证最新版 Jupyter Viewer，打开示例。
```

下载、写入或打开文件时，Codex 可能请你确认。阅读和编辑无需 Python，保存需要写入权限。

[查看变量](#查看变量) · [向 Codex 提问](#向-codex-提问) · [安装与验证](#一句话安装) · [Agent 安装指南](docs/install.md) · [手动安装 v0.8.2](#安装-v082) · [初次打开](#初次打开) · [配置 Python 运行环境](#在本机运行-python)

![浅色模式下的每周订单示例，包含内嵌图表、公式和已保存的 Python 输出](docs/preview.png)

图中是[每周订单](examples/weekly-orders.ipynb)示例。点击图表可以放大。演示图由测试程序在模拟宿主中加载真实插件生成，使用的是合成数据。

<details>
<summary>观看 15 秒操作演示 · 搜索标题、编辑、运行和保存（旧版目录布局）</summary>

![在目录中搜索 Saturday，编辑 Python 显示精度后运行并保存 22.58% 的结果](docs/walkthrough.gif)

演示使用模拟宿主中的真实插件和本机 Python 内核。为便于观看，已压缩等待时间，并略去含本机路径的解释器确认画面。实际运行前请核对解释器和工作目录。
</details>

## 需要安装什么

| 用途 | 前提 |
| --- | --- |
| 预览 | 支持 MCP App 文件入口的 Codex 桌面端和 Node.js 22+。仓库已包含构建产物。 |
| 编辑并保存 | 宿主提供写入权限和文件版本。默认手动保存。 |
| 执行 Python | 本地可信的 Python 环境，装有 `jupyter_client`、`ipykernel` 以及代码使用的依赖。 |

日常使用无需浏览器扩展，无需手动启动 Jupyter 服务或执行 npm 安装。插件默认跟随宿主语言。点击工具栏中的 EN 或「中文」即可切换，未保存内容会保留。若宿主禁止存储，语言选择只在本次会话有效。

| 平台 | 自动化检查 | 桌面验证 |
| --- | --- | --- |
| macOS | 内核、草稿、本地安装包、浏览器交互 | 已在 Apple 芯片 Mac 上实测 0.7 系列预览版的查找、替换、Python 自动提示和左侧目录。Intel Mac 未验证。 |
| Windows | 内核、草稿、指定 Node 路径的本地安装包 | 实验性支持，按下方 PowerShell 步骤安装。 |
| Linux（Ubuntu） | 内核、草稿、本地安装包 | 桌面集成尚未验证。 |

## 草稿恢复和自动保存

在可写 Notebook 中，点击保存图标旁的「保存选项」。下面两个开关每次打开文件时都默认关闭，可以独立启用。

| 选项 | 工作方式 |
| --- | --- |
| 保留本机草稿 | 停止修改 750 毫秒后，插件单独保存一份草稿。关闭标签前请等到出现「已保留本机草稿」。原文件要等保存后才会更新。 |
| 自动保存原文件 | 停止修改 2 秒后，通过宿主写入原文件，包括运行输出。弹窗打开时暂缓，写入失败或发生冲突后自动关闭。 |

**数字精度**　v0.8.2 保存文件和草稿时，会保留未修改数字的 JSON 原文，包括元数据、附件和输出中的数字。若宿主无法无损保留这些数字，受影响的文件将以只读方式打开，或暂停恢复相关草稿。请保留原文件和草稿，更新宿主后重新打开。

如果文件仅因数字精度保护而只读，可点击警告旁的「查看本机草稿」，选择此文件的草稿，核对 JSON 原文后点击「复制草稿」或手动复制。此模式下不能恢复、删除、编辑或保存。宿主仍须提供写入权限和文件版本标识。

使用 v0.8.1 时，即使只编辑了其他单元格，保存文件或草稿也可能导致数字舍入。升级无法找回已丢失的精度。请与可信备份或历史版本核对，在单独的副本中恢复原值。

恢复时重新打开同一文件，进入「保存选项」，选择草稿并查看 JSON。点击「恢复到编辑器」后，自动保存会关闭。请核对修改，再手动保存。如果加载的文件版本或内容与草稿基准不符，只能查看或复制，不能直接恢复。有未保存的编辑时，请先处理这些修改。

![使用合成数据在真实插件中展示草稿恢复选项](docs/saving.png)

草稿以**明文**写入 `~/.codex-jupyter-viewer/drafts`，包括代码、附件和输出。敏感文件请勿开启。单份草稿连同封装信息最多 8 MiB。草稿按文件真实路径区分，每个标签页保留独立副本。保存成功或放弃修改会清理当前标签对应的草稿。关闭开关会保留已有副本，如需删除，请点击「删除草稿」并确认。移动或重命名原文件后，原路径下的草稿不会自动关联。若宿主未提供路径、无法进行安全哈希计算或存储不可用，仍可手动保存。

## 目录和单元格操作

单击查找旁的「标题目录」展开或收起，悬停可临时查看。扣除右侧文件树后，若可用宽度达到 880 像素，含标题的 Notebook 默认在左侧固定显示目录。宿主允许本地存储时会记住你的选择。空间不足时，目录浮在正文上方，跳转、点击外部或按 Esc 可收起。

点击箭头折叠或展开章节。可以直接点标题跳转，也可以筛选 Markdown 标题后按 Enter 跳到第一项。目标单元格会自动展开，对应标题整行短暂亮蓝。手动滚动正文时，目录会标出当前章节。目录包含未保存的修改，忽略代码围栏中的伪标题。

![左侧目录选中周六占比，正文对应标题整行以浅蓝色高亮](docs/outline.png)

选中单元格后点击「…」打开操作菜单。

- **复制、剪切、粘贴**可在命令模式按 C、X、V。剪贴内容仅在当前 Notebook 页面内有效，不占用系统剪贴板。粘贴到下方时保留附件和输出，按文件格式生成新 ID。
- **分段运行**时，「上方」和「下方」都跳过当前格。要包含当前格，请选「从当前格运行到末尾」。确认后依次运行非空代码格，遇错停止。
- **清除输出**会同时清除执行序号。清除全部需要确认，两种清除均可撤销。清除不会重启内核。

![单元格操作菜单中的剪贴、分段运行和清除输出选项](docs/actions.png)

## 查看变量

1. 打开[每周订单](examples/weekly-orders.ipynb)。内核关闭时也能看到保存的百分比。要查看计算过程中的变量，请先核对代码，确认可信后再[运行这一格](#在本机运行-python)。
2. 内核空闲时打开「变量」。列表只显示名称和类型。选择 `share`，查看 **22.6%** 对应的小数。像 `orders` 这样的列表只能查看类型，无法展开内容。
3. 选择普通 pandas DataFrame，可查看行列总数和左上角样本。「返回列表」将焦点移回原行。运行代码、替换变量或引用过期后，点击「刷新」再选。按 Esc 关闭。原表被就地修改后，再次选择会读取当时的样本。

查看器只向当前内核发出固定的只读查询。查看变量不会启动内核、运行单元格、导入 pandas 或增加执行历史，也不会把预览写入文件、草稿或对话。支持内置数字、布尔值、字符串及已加载的常用 NumPy 标量。自定义对象和不支持的表格结构会显示占位提示。内核不支持查询时仍可正常运行代码。

列表最多 100 项，样本最多 20 行 × 10 列，每项文本最多 200 字符。完整响应含结构和转义最多 64 KiB。每批用于保留名称、核对标量身份的空间上限为 1 MiB，约 60 秒后释放，表格只用弱引用。超出容量时可返回列表选较小的值。[会话隔离与验证](docs/plans/v0.8.2.md)限于应用内。宿主只能标识文件，同一文件的另一标签若完整复制原会话的全套凭据，宿主无法区分。

## 向 Codex 提问

从 v0.8.0 起，你可以在本地整理问题，无需先保存 Notebook。复制哪些内容、是否粘贴到对话中，都由你决定。

1. 在单元格右上角点问号气泡，引用这一格的当前源码，包含未保存的修改。也可点某条报错下的「就此报错向 Codex 提问」，只引用错误类型和消息首行，省略源码和调用栈。
2. 补充问题，编辑或移除引用。核对「复制预览」里的密钥和路径。引用来源变化时，请移除引用或取消后重新选择。
3. 点「复制提问」，自行粘贴到 Codex 对话并决定是否发送。剪贴板不可用或复制超时时，可选中预览文本手动复制。若曾超时，粘贴前请核对剪贴板内容。复制前按 Esc 可取消。

提问只在本地准备文本，不写入对话草稿、不发送消息，也不会运行单元格或保存 Notebook。下图在模拟宿主中用[每周订单](examples/weekly-orders.ipynb)演示如何只保留两行计算代码，询问如何把周日也计入占比。

![英文提问窗口中显示周末订单占比问题、可编辑的两行源码和最终复制预览](docs/ask-codex.png)

[独立验收](docs/plans/v0.8.0.md#交接记录)在真实 Chrome 中使用模拟宿主和替身剪贴板，覆盖 11 个场景、29 次预览核对。此功能尚未在 Codex 桌面端、系统剪贴板及真实输入法下验证。

## 全文查找、替换与 Python 补全

1. 点击工具栏的放大镜，或在查看器中按 **⌘F / Ctrl+F**。用[每周订单](examples/weekly-orders.ipynb)搜索 `Saturday`，共五处匹配，其中一处来自已保存的输出。按 Enter 前进，Shift+Enter 后退，点击 **Aa** 区分大小写。
2. 搜索覆盖 Markdown、代码、原始文本的当前源码（包括未保存修改），以及文本输出和错误回溯。点击铅笔可在编辑器中选中匹配文字。展开左侧箭头进行字面替换，替换内容留空即可删除匹配文字。
3. **全部替换**需要确认，可一次撤销。只修改源码，保留输出、附件和元数据。旧输出可能与新代码不符，请按需重新运行。只读或执行期间禁用替换。

![在每周订单中查找 Saturday 并展开替换栏](docs/find.png)

在 Python 代码格输入 `pr` 就会出现候选，继续输入 `i` 可缩小到 `print`。用 ↑/↓ 选择，**Tab** 接受，**Esc** 收起，回车仍然换行。补全来自 Python 关键字、内置函数和当前格中的名称，无需联网或启动内核。

![输入 pr 后自动显示 print 等 Python 候选](docs/completion.png)

## 快捷键

选中单元格，按 Esc 退出编辑。在命令模式下用 J/K 或 ↓/↑ 移动，Enter 编辑，A/B 在上方或下方插入代码格，M/Y 转为 Markdown 或代码。Ctrl+Enter 原地运行，Shift+Enter 运行并前进。首次启动内核仍需要确认。

## 一句话安装

Agent 按最新公开稳定版对应的[安装指南](docs/install.md)核对桌面配置、全部市场和已有插件，优先复用 Node.js 22+。若找不到合适的版本，Agent 会先征得同意，再下载官方二进制包到用户专用目录。首次安装无需 Git、npm 或 Python。原生 Windows 支持仍为实验性。

安装后分别报告发行包、当前安装、MCP 服务和桌面显示。保持内核关闭，检查每周订单副本的图表和已保存的 **Saturday: 22.6%**。遇到文件授权提示或需要选择查看器时，参见[初次打开](#初次打开)。同源同版已启用时只验证。下载失败或摘要不符时保留原安装。升级前需确认并保留旧目录，恢复未完成时按报告核对残留项。

[Apple 芯片 Mac 实测](docs/plans/v0.7.2.md)中，远程市场全量查询在 60 秒后超时，原因未定。预检不完整时安装会暂停，请排查后重新预检。该次自动安装未完成。手动安装后，用户首次手动打开示例，重开时确认了文件权限，预览与交互通过。v0.7.2 公开包已在隔离配置中通过首次安装和同版复验。全新桌面对话中仅凭一句话完成安装并打开示例的流程仍待验证。

## 安装 v0.8.2

**手动安装前**，按[只读预检](docs/install.md#2-只读预检)核对所有来源。使用桌面端对应的 CLI 和配置，在原工作区和无项目配置的目录各执行一次 `codex plugin marketplace list --json` 和 `codex plugin list --available --json`。若有冲突、超时、警告、结果不完整或不一致，停止操作，保留现有安装，排查后重新预检。下方命令仅用于无冲突的首次安装。已有安装请先看[升级、回退和卸载](#升级回退和卸载)。

上一稳定版 [v0.8.1 安装说明](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.8.1/README.zh-CN.md#安装-v081)和[发行包](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.8.1)仍可查阅。

需要旧版时可查阅 [v0.7.2 手动安装说明](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.2/README.zh-CN.md#安装-v072)和[发行包](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.7.2)，或 [v0.7.1 手动安装说明](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.1/README.zh-CN.md#安装-v071)和[发行包](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.7.1)。两个版本都须先通过预检。v0.7.1 仅支持手动安装。

- **Mac 已安装 Git**，通过预检后可执行下方三条命令，无需下载 ZIP。
- **Windows 或未安装 Git 的 Mac**，请从 [v0.8.2 发布页](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.8.2) 下载安装包和配套的 SHA-256 文件，放在同一个空目录中。macOS 执行 `shasum -a 256 -c *.zip.sha256`，Windows 对比 `Get-FileHash *.zip -Algorithm SHA256` 和 `Get-Content *.zip.sha256`。校验一致后再解压。GitHub 自动生成的源码 ZIP 有不同的校验值。

### macOS

在终端执行以下命令，需要可用的 Codex CLI。

```sh
codex plugin marketplace add MrLQQ/codex-jupyter-viewer --ref v0.8.2
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

启动器会在 Homebrew、/usr/local/bin、ChatGPT 桌面应用包和 PATH 中查找 Node.js。若找不到 `codex`，可检查测试机上的内置路径 `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`。如存在，用完整路径替换命令中的 `codex`。

使用本地安装包时，将校验过的 ZIP 解压到长期保留的目录，保留隐藏文件。进入含有 `package.json` 的目录，将上方第一条命令换成 `codex plugin marketplace add "$PWD"`，再执行后两条命令。

如果磁盘空间充足，但 macOS 的 `unzip` 解压 `tests/运行验收.ipynb` 时提示写入失败，可在下载目录执行 `ditto -x -k "viewer.zip" "viewer-files"`。把 `viewer.zip` 换成实际的压缩包名，目标目录请用新名称。解压后进入包含 `package.json` 的目录，再注册插件市场。

### Windows 实验版

先准备 Node.js 22+ 和支持插件命令的 Codex CLI。解压校验过的发行包，保留隐藏文件。在包含 `package.json` 的目录中打开 PowerShell，执行以下命令。生成的本地插件市场会直接使用当前 Node 的绝对路径。

```powershell
$market = Join-Path $HOME "codex-notebooks-0.8.2"
node .\scripts\prepare-local.mjs "$market"
codex plugin marketplace add "$market"
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

目标目录必须是**尚不存在的新目录**，创建后请保留。如果 Node 路径改变，请生成新目录并更新本地市场配置。上方 macOS 的 Git 直装方式依赖 /bin/sh，原生 Windows 请使用本节步骤。

### 升级、回退和卸载

保存工作，关闭 Notebook 标签并保留旧版安装目录。先完成[全部来源预检](docs/install.md#2-只读预检)，确认当前安装来自本项目的专用市场。来源不明、冲突或查询不完整时停止。仅在确认卸载或已准备好恢复旧版并决定切换目录时，才执行下面两条命令。

```sh
codex plugin remove codex-jupyter-viewer@mrlqq-notebooks
codex plugin marketplace remove mrlqq-notebooks
```

升级时用新版目录重新执行安装步骤。回退时再次移除并注册保留的旧目录。Windows 若未移动 Node，可直接复用之前生成的本地市场。核对安装版本后重新打开 Notebook。只想卸载时，执行移除命令即可。原始文件和本机草稿仍会保留。

### 初次打开

在 Codex 中打开[每周订单](examples/weekly-orders.ipynb)的本地副本。保持内核关闭，检查是否能看到 **Jupyter Viewer** 的标题目录和查找按钮，以及图表和已保存的结果 **22.6%**。

**文件打开授权。** Codex 可能询问是否允许 `codex-jupyter-viewer` 打开 `.ipynb` 文件。只想试用可选「允许一次」。若希望持续授权，可选「始终允许」。选择「在 ChatGPT 查看器中打开」会使用内置查看器。

**查看器选择。** 若文件已在内置查看器中显示，可从文件面板右上角的下载箭头或「打开」菜单选择 **Jupyter Viewer**。

升级后若重开标签页仍显示旧版，请先保存工作，完全退出并重新打开桌面端，再用新的示例副本检查。无需清空缓存或重装。

- 双击文字或代码即可编辑，Esc 返回预览，⌘S 或 Ctrl+S 保存。外部程序修改文件时，插件会阻止覆盖。重新加载前先复制需要保留的修改。
- 文件夹按钮显示或隐藏文件树。可搜索最近的 Git 项目或当前 Notebook 所在目录，其中可能包含隐藏文件名。其他文件由宿主打开。
- 如果想切回原来的查看方式，在同一菜单选择「内置」。

## 在本机运行 Python

**只运行可信代码。** 代码具有当前用户的文件和网络权限。每个标签的变量独立，内核不提供安全沙箱。工作目录是 Notebook 实际所在的目录。打开文件不会执行任何单元格。

1. 点击工具栏的内核状态或首次运行按钮。核对解释器来源、完整路径和链接目标，再点「信任并检查」。这会启动所选 Python，检查两个内核包及最多 128 个静态导入的顶层模块，不运行单元格。两个内核包都须通过检查。业务模块分别提示「未找到模块」或「无法确认模块是否可用」，两种提示均不阻止确认运行，也不会自动安装。动态导入、项目模块和版本兼容性仍需自行核对。
2. 列表为空时，可选择「手动指定 Python」，粘贴可信解释器的绝对路径并核对，或重新检查。选择仅用于当前标签。也可复制检查请求，自己粘贴给 Codex。未发现候选时仍可阅读和编辑，插件不会下载 Python。
3. 已有 `jupyter_client` 和 `ipykernel` 时可以直接使用，不下载或重装。若缺少内核包且基础解释器支持创建环境，可点「创建专用环境」。核对基础解释器、目标和来源，再点「同意创建并下载」。只从官方 PyPI 安装这两个包及必要的预编译依赖。不会根据 Notebook 的导入安装其他包。
4. 创建、安装和临时内核启动与关闭验证完成后，核对结果，再单独确认运行。切换会清空旧变量，运行中不能切换。确认切换后先验证新内核，验证失败时保留原内核。取消或 Esc 可停止准备。准备失败时检查磁盘、权限、网络和预编译包兼容性，或手动指定已准备好的本地 Python。

插件优先读取已有的 `~/.codex-jupyter-viewer/python-paths`，随后检查旧版 `venv`、已就绪的专用环境、pyenv 全局选择、活动 venv 或 Conda、Conda 环境清单和 uv 管理的 CPython。无需修改路径文件。项目内解释器请主动指定。

**停止准备**　请点「取消」或按 Esc。Windows 会为每次准备单独建立一个作业对象（Job Object）。如果无法启用这项保护，插件会在创建环境和下载依赖前停止，仍可阅读 Notebook 或手动指定已有 Python。macOS 和 Linux 上，强制结束准备进程可能留下仍在运行的子进程。

**准备中断后**　取消、失败或中断后，未完成的非空目录会原地保留并占用空间，不能选用。重新授权后会在新目录重试。按上次显示的「安装位置」找到 `~/.codex-jupyter-viewer/environments/<id>/`。确认准备进程已停止、父目录的 `ready.json` 没有指向该编号后，仅清理能确认属于本次的文件。归属不明时保留原样，切勿清空父目录。

**移除专用环境**　关闭正在使用它的内核，在 `~/.codex-jupyter-viewer/environments/` 核对 `ready.json` 的 `id` 与安装时显示的目录名一致。仅移除匹配的 `ready.json` 和该目录。不要移动虚拟环境、删除整个父目录或清理归属不明的文件。原有解释器、旧版环境、配置和草稿应保留。

单元格下方的耗时从向内核发出执行请求开始计算，不含内核启动时间，只在当前页面显示，不写入文件。

打开[运行示例](tests/运行验收.ipynb)，点击「全部运行」，核对解释器和工作目录并确认。应能看到两条进度信息、数字 **42** 和结果表格。

![深色模式下的项目文件树和真实 Python 内核运行结果，包含数字 42 和表格](docs/run.png)

点击 ▶ 运行单格，或按 Shift+Enter 运行并前进。后续单格会复用当前会话。「全部运行」每次都会确认，遇错停止。方形按钮中断执行，圆箭头重启内核，电源按钮关闭内核。默认需要手动保存运行输出。

## 限制与开发

- 支持 nbformat 4、Python 和静态输出。暂不支持交互式标准输入、JavaScript 组件或自动加载远程图片。HTML 表格仅提取文本重建。
- 单格最长运行 120 秒，最多保留 256 条消息和约 2 MiB 序列化输出。内核空闲约 15 分钟后回收。关闭面板时的清理依赖宿主发送退出通知。
- 开发需准备 Node.js 22+、npm 和 Chrome。安装测试使用 Python 3 制作临时 ZIP，再清空 PATH 运行安装器。可用 `CHROME_PATH` 或 `CODEX_CLI` 覆盖 macOS 默认路径。若当前插件市场指向源码目录，请在独立副本中构建。

```sh
npm ci --ignore-scripts
npm test
# macOS 完整集成测试。请确认候选列表中第一项 Python 可信且依赖齐全
VIEWER_KERNEL_TESTS=1 VIEWER_TIMEOUT_TEST=1 node --test tests/*.test.mjs
# 重新生成 README 截图
VIEWER_KERNEL_TESTS=1 PREVIEW_SCREENSHOT=docs/preview.png ASK_EXAMPLE_SCREENSHOT=docs/ask-codex.png OUTLINE_SCREENSHOT=docs/outline.png KERNEL_SCREENSHOT=docs/run.png ACTIONS_SCREENSHOT=docs/actions.png node --test tests/viewer.test.mjs
SAVING_SCREENSHOT=docs/saving.png node --test tests/saving.test.mjs
# 对 500 个合成单元格和 249 张图表做三轮测量
node scripts/profile.mjs
```

测试使用合成文件与临时 Codex 配置。真实超时测试约需两分钟。跨平台测试范围见[工作流](.github/workflows/check.yml)。

维护者可在干净的 Git 工作区运行 `python3 scripts/package_release.py`。脚本通过 Python 标准库和 Git 打包已提交的文件，输出到 `release/`，文件名带有插件版本和提交编号。

本项目独立于 OpenAI 和 Project Jupyter。原创代码采用 [Apache-2.0](LICENSE)。另见[项目致谢](NOTICE.md)和[第三方依赖许可](plugin/dist/THIRD_PARTY_NOTICES.txt)。
