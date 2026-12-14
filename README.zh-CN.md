# Codex 的 Jupyter 查看器

[English](README.md) · **简体中文** · [下载示例](examples/weekly-orders.ipynb) · [开发路线](ROADMAP.md)

在 Codex 桌面端的文件面板中打开 `.ipynb`，一边对话，一边看图、读公式、编辑单元格，或在本机运行可信的 Python 代码。它是独立社区插件，安装后 Codex 应用本身保持原样。

![浅色模式下的每周订单示例，包含内嵌图表、公式和已保存的 Python 输出](docs/preview.png)

**不装 Python 也能试。** 在 Codex 中打开[每周订单](examples/weekly-orders.ipynb)。内核未启动时，应该能看到柱状图、计算公式和已保存的周六占比 22.6%。点击图表可以放大。两张演示图都由测试程序在模拟宿主中加载真实插件生成，使用的是合成数据。

## 需要安装什么

| 用途 | 前提 |
| --- | --- |
| 预览 | 支持 MCP App 文件入口的 Codex 桌面端和 Node.js 22+。仓库已包含构建产物。 |
| 编辑并保存 | 宿主提供写入权限和文件版本。关闭前请手动保存。 |
| 执行 Python | 本地可信的 Python 环境，装有 `jupyter_client`、`ipykernel` 以及代码使用的依赖。 |

日常使用无需浏览器扩展，无需手动启动 Jupyter 服务或执行 npm 安装。插件默认跟随宿主语言。点击工具栏中的 EN 或「中文」即可切换，未保存内容会保留。若宿主禁止存储，语言选择只在本次会话有效。已有 macOS 桌面使用验证，Windows 提供实验性安装方式，Linux 桌面尚未验证。

## 快捷键

选中单元格，按 Esc 退出编辑。在命令模式下用 J/K 或 ↓/↑ 移动，Enter 编辑，A/B 在上方或下方插入代码格，M/Y 转为 Markdown 或代码。Ctrl+Enter 原地运行，Shift+Enter 运行并前进。首次启动内核仍需要确认。

## 安装 v0.5.0-beta.1

当前分支为预览版。稳定版请使用 [main](https://github.com/MrLQQ/codex-jupyter-viewer/tree/main)。

### macOS

在终端执行以下命令，需要可用的 Codex CLI。

```sh
codex plugin marketplace add MrLQQ/codex-jupyter-viewer --ref feature/v0.5
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

启动器会在 Homebrew、/usr/local/bin、ChatGPT 桌面应用包和 PATH 中查找 Node.js。若找不到 `codex`，可检查测试机上的内置路径 `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`。如存在，用完整路径替换命令中的 `codex`。

也可将[源码 ZIP](https://github.com/MrLQQ/codex-jupyter-viewer/archive/refs/heads/feature/v0.5.zip) 解压到长期保留的目录，保留隐藏文件。进入解压后的仓库根目录，将上方第一条命令换成 `codex plugin marketplace add "$PWD"`。

### Windows 实验版

先准备 Node.js 22+ 和支持插件命令的 Codex CLI。下载并解压[源码 ZIP](https://github.com/MrLQQ/codex-jupyter-viewer/archive/refs/heads/feature/v0.5.zip)，保留隐藏文件。在包含 `package.json` 的目录中打开 PowerShell，执行以下命令。生成的本地插件市场会直接使用当前 Node 的绝对路径。

```powershell
$market = Join-Path $HOME "codex-notebooks-0.5.0-beta.1"
node .\scripts\prepare-local.mjs "$market"
codex plugin marketplace add "$market"
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

目标目录必须是**尚不存在的新目录**，创建后请保留。如果 Node 路径改变，请生成新目录并更新本地市场配置。上方 macOS 的 Git 直装方式依赖 /bin/sh，原生 Windows 请使用本节步骤。

### 初次打开

若仍显示内置预览，在文件面板右上角的下载箭头或「打开」菜单中，找到应用内查看器并选择 **Jupyter Viewer**。是否记住该选择由宿主控制。若仍看到缓存的旧页面，先保存修改，再重开标签页或重启桌面端。

- 双击文字或代码即可编辑，Esc 返回预览，⌘S 或 Ctrl+S 保存。外部程序修改文件时，插件会阻止覆盖。重新加载前先复制需要保留的修改。
- 文件夹按钮显示或隐藏文件树。可搜索最近的 Git 项目或当前 Notebook 所在目录，其中可能包含隐藏文件名。其他文件由宿主打开。
- 如果想切回原来的查看方式，在同一菜单选择「内置」。

## 在本机运行 Python

**只运行可信代码。** 代码具有当前用户的文件和网络权限。每个标签的变量独立，内核不提供安全沙箱。工作目录是 Notebook 实际所在的目录。打开文件不会执行任何单元格。

如需创建专用环境，按操作系统选择一组命令执行一次即可。

**macOS**

```sh
python3 -m venv "$HOME/.codex-jupyter-viewer/venv"
"$HOME/.codex-jupyter-viewer/venv/bin/python" -m pip install jupyter_client ipykernel
```

**Windows PowerShell**

```powershell
py -3 -m venv "$HOME\.codex-jupyter-viewer\venv"
& "$HOME\.codex-jupyter-viewer\venv\Scripts\python.exe" -m pip install jupyter_client ipykernel
```

已有环境时，可在 `~/.codex-jupyter-viewer/python-paths` 中按行填写解释器绝对路径，文件使用 UTF-8 编码。插件优先读取该列表，随后检查专用环境、pyenv 全局选择、宿主传入的活动 venv 或 Conda 路径、Conda 环境清单及 uv 管理的 CPython 目录。插件不会在项目中搜索解释器。要使用可信的项目虚拟环境，请手动填写其 Python 绝对路径。发现阶段只检查可执行文件，启动失败时请检查所选环境中的依赖。

打开[运行示例](tests/运行验收.ipynb)，点击「全部运行」，核对解释器和工作目录并确认。应能看到两条进度信息、数字 **42** 和结果表格。

![深色模式下的项目文件树和真实 Python 内核运行结果，包含数字 42 和表格](docs/run.png)

点击 ▶ 运行单格，或按 Shift+Enter 运行并前进。后续单格会复用当前会话。「全部运行」每次都会确认，遇错停止。方形按钮中断执行，圆箭头重启内核，电源按钮关闭内核。运行后需手动保存才能写入输出。

## 限制与开发

- 支持 nbformat 4、Python 和静态输出。暂不支持交互式标准输入、JavaScript 组件或自动加载远程图片。HTML 表格仅提取文本重建。
- 单格最长运行 120 秒，最多保留 256 条消息和约 2 MiB 序列化输出。内核空闲约 15 分钟后回收。关闭面板时的清理依赖宿主发送退出通知。
- 开发需准备 Node.js 22+、npm 和 Chrome。可用 `CHROME_PATH` 或 `CODEX_CLI` 覆盖 macOS 默认路径。若当前插件市场指向源码目录，请在独立副本中构建。

```sh
npm ci --ignore-scripts
npm test
# macOS 完整集成测试。请确认候选列表中第一项 Python 可信且依赖齐全
VIEWER_KERNEL_TESTS=1 VIEWER_TIMEOUT_TEST=1 node --test tests/*.test.mjs
# 重新生成两张 README 截图
VIEWER_KERNEL_TESTS=1 PREVIEW_SCREENSHOT=docs/preview.png KERNEL_SCREENSHOT=docs/run.png node --test tests/viewer.test.mjs
```

测试使用合成文件与临时 Codex 配置。真实超时测试约需两分钟。跨平台测试范围见[工作流](.github/workflows/check.yml)。

本项目独立于 OpenAI 和 Project Jupyter。原创代码采用 [Apache-2.0](LICENSE)。另见[项目致谢](NOTICE.md)和[第三方依赖许可](plugin/dist/THIRD_PARTY_NOTICES.txt)。
