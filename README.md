# Jupyter Viewer for Codex

Read, edit and run Jupyter notebooks in the Codex desktop file panel. Open an `.ipynb` from the project tree to see Markdown attachments, equations, code, tables and saved images alongside your conversation. This independent community plugin leaves the desktop application unchanged.

**macOS · v0.3.1 · Apache-2.0** · [中文说明](#中文说明) · [Example notebook](tests/运行验收.ipynb)

## Install

You need a Codex desktop build that supports MCP App file entrypoints and a Node.js 22+ runtime. The launcher checks Homebrew, the desktop app's bundled runtime and PATH. Python is optional for preview and editing. The repository includes the built plugin, so installation does not require npm, a Jupyter server or a browser extension.

With a compatible Codex CLI on PATH, run these commands in Terminal.

```sh
codex plugin marketplace add MrLQQ/codex-jupyter-viewer --ref main
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

Alternatively, download and extract the [source ZIP](https://github.com/MrLQQ/codex-jupyter-viewer/archive/refs/heads/main.zip) into a permanent folder. Keep the hidden files. From the extracted repository root, use `codex plugin marketplace add "$PWD"` in place of the first command. The desktop build tested on macOS also ships a CLI at `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`. Use its full path in place of `codex` if necessary.

Open an `.ipynb`. If the built-in preview appears, use the upper-right download or **Open** menu, then choose **Jupyter Viewer** under the in-app viewers. The host may offer to remember your choice. If the old panel is still cached, save pending edits and reopen the file or restart the desktop app.

## Try it

- Double-click a cell to edit. Press Esc to preview, then ⌘S to save. Saving requires host write permission and a file version. Conflicting edits block overwrites. Save before closing a tab.
- Use the folder icon to toggle the project tree. It lists names under the nearest Git root or the notebook's folder. Hidden names can appear. The host handles opening other files.
- To run code, configure Python below. Open the [demo](tests/运行验收.ipynb), click **全部运行** (Run All), review the interpreter and working directory and confirm. Expect two progress lines, the number **42** and a table.
- Click ▶ for a single cell or press Shift+Enter to advance. Run All asks every time and stops on errors. The square interrupts, the circular arrow restarts and the power button closes the kernel. Finished outputs stay in memory until you save.

## Optional Python setup

**Only run code you trust.** Execution uses your local user permissions, including file and network access. Each tab has its own kernel. This separates variables but provides no security sandbox. The working directory is the notebook's physical parent folder. Opening a notebook never executes its cells.

Use an existing interpreter with `jupyter_client` and `ipykernel` installed. Put one absolute path per line in `~/.codex-jupyter-viewer/python-paths`. The plugin also checks the virtual environment below and global pyenv versions from `~/.pyenv/version`. It ignores interpreter commands embedded in notebooks. A candidate must be executable. Missing Python packages surface on startup.

To create a dedicated environment instead, run these commands once.

```sh
python3 -m venv "$HOME/.codex-jupyter-viewer/venv"
"$HOME/.codex-jupyter-viewer/venv/bin/python" -m pip install jupyter_client ipykernel
```

Install libraries imported by your notebook in that same environment. Shell startup files and credentials are not automatically inherited. The plugin uses a local stdio MCP service and starts Python on demand.

## Limits

- Tested on macOS. The current launcher uses `/bin/sh`. Native Windows is unsupported and Linux is unverified. The interface is in Chinese.
- Supports nbformat 4 and Python execution. No interactive stdin, JavaScript widgets or automatic remote image fetching. HTML tables are rebuilt as text cells without scripts, styling or event handlers.
- A cell times out after 120 seconds and idle kernels expire after about 15 minutes. Each run captures up to 256 output messages and roughly 2 MiB of serialized output. Closing the panel requests cleanup when the host sends a teardown event.
- Installing a local marketplace does not publish the plugin to the official directory. This project is independent of OpenAI and Project Jupyter.

## Develop

Node.js 22+, npm and Google Chrome are needed for the browser tests. Set `CHROME_PATH` or `CODEX_CLI` to override the macOS defaults. Build in a separate checkout if your local marketplace points to this directory.

```sh
npm ci --ignore-scripts
npm test
# Optional integration tests with a configured local Python environment
VIEWER_KERNEL_TESTS=1 VIEWER_TIMEOUT_TEST=1 node --test tests/*.test.mjs
```

The tests generate the image-heavy notebook locally. The desktop discovery test creates a temporary Codex profile. The optional timeout test takes about two minutes. Release builds include the JavaScript bundles, the kernel helper and third-party notices in `plugin/dist/`.

## 中文说明

这是一个独立的 Codex 桌面插件，支持预览和编辑 Notebook、项目文件树、手动保存及本机 Python 执行。已在 macOS 上验证。当前版本不支持原生 Windows，Linux 尚未验证。

1. 按 [Install](#install) 添加插件市场并安装。需要支持文件入口的 Codex 桌面端和 Node.js 22+。启动器会查找桌面应用内置的 Node。预览和编辑无需 Python、JupyterLab 或浏览器扩展。
2. 从文件树点击 Notebook。若仍是内置预览，在右上角下载箭头或「打开」菜单中选择 Jupyter Viewer。双击单元格编辑，按 Esc 返回预览，按 ⌘S 保存。关闭标签前请确认已保存。
3. 如需运行代码，按 [Python 环境说明](#optional-python-setup) 创建专用虚拟环境，或将已有解释器的绝对路径写入 `~/.codex-jupyter-viewer/python-paths`，每行一个。解释器需安装 `jupyter_client` 和 `ipykernel`。
4. 打开[运行验收](tests/运行验收.ipynb)，点「全部运行」。确认环境后会看到两条进度、数字 42 和表格。Shift+Enter 运行并移至下一格。运行结果需手动保存。
5. **仅运行可信代码。** 代码可读写本机文件和访问网络。各标签变量独立，内核不提供操作系统级隔离。单格执行上限为 120 秒，内核空闲约 15 分钟后回收。

## License

Original project code is licensed under [Apache-2.0](LICENSE). See [NOTICE.md](NOTICE.md) for reference projects and [third-party notices](plugin/dist/THIRD_PARTY_NOTICES.txt) for bundled dependency licenses.
