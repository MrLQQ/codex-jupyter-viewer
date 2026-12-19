# Jupyter Viewer for Codex

**English** · [简体中文](README.zh-CN.md) · [Try a notebook](examples/weekly-orders.ipynb) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Open, edit and save Jupyter notebooks (`.ipynb`) beside your conversation in the Codex desktop app. Follow the outline through a long notebook, inspect saved charts and equations, or run trusted Python cells locally. This independent community plugin leaves the desktop app unchanged.

**[Install v0.7.1](#install-v071)** · [Open your first notebook](#open-a-notebook) · [Set up Python for execution](#run-python-locally)

Start with the viewer. You can read and edit notebooks without Python. Saving requires write access from Codex. [One-prompt installation is in testing for v0.7.2](#one-prompt-installation-candidate).

![Light theme showing an embedded weekly orders chart, an equation and a saved Python result](docs/preview.png)

The screenshot shows [Weekly orders](examples/weekly-orders.ipynb). Click the chart in the viewer to enlarge it. The screenshots show the built viewer inside a simulated host using synthetic data.

<details>
<summary>Watch the 15-second walkthrough · Find a heading, edit, run and save (earlier outline layout)</summary>

![Filter the outline for Saturday, edit the Python format and save the updated 22.58% result](docs/walkthrough.gif)

The built plugin runs in a simulated host with a real local Python kernel. This time-compressed demo skips the interpreter confirmation screen to keep local paths private. Confirm the interpreter and working directory before running your own code.
</details>

## What you need

| Task | Requirements |
| --- | --- |
| Preview | A Codex desktop build with MCP App file entrypoints and Node.js 22+. The built viewer is included. |
| Edit and save | A writable, versioned resource supplied by the host. Manual save is the default. |
| Execute Python | A trusted local Python with `jupyter_client`, `ipykernel` and the packages used by your notebook. |

No browser extension, separate Jupyter server or npm install is required for normal use. The viewer follows the host language. Use **EN** or **中文** in the toolbar to switch without losing edits. If the host blocks storage, the choice lasts for this session.

| Platform | Automated checks | Desktop verification |
| --- | --- | --- |
| macOS | Kernel, drafts, local package and browser tests | Tested on Apple Silicon with the 0.7 previews, including find, replace, Python suggestions and the outline sidebar. Intel Macs are unverified. |
| Windows | Kernel, drafts and local package with a pinned Node executable | Experimental. Use the PowerShell steps below. |
| Linux (Ubuntu) | Kernel, drafts and local package | Desktop integration unverified. |

## Drafts and autosave

Open **Save options** beside the save icon in a writable notebook. Both switches start off for each tab. You can enable either one independently.

| Option | What happens |
| --- | --- |
| Keep local drafts | After 750 ms without changes the plugin stores a separate snapshot. Wait for **Draft stored locally** before closing. The original stays unchanged until saved. |
| Autosave this notebook | After 2 seconds without changes the plugin writes the notebook, including outputs, through the host. It pauses while dialogs are open and turns off after a write failure or conflict. |

To recover, reopen the same file, choose **Save options**, select a draft and review the JSON. **Restore to editor** leaves the original untouched and switches off autosave. Check your edits, then save manually. If the loaded version or content differs from the draft’s base, you can view or copy the draft but cannot apply it. Resolve any unsaved edits first.

![Recovery controls in the actual viewer using synthetic data](docs/saving.png)

Drafts are **plaintext copies**, including code, attachments and outputs, under `~/.codex-jupyter-viewer/drafts`. Avoid enabling them for sensitive notebooks. The limit is 8 MiB per serialized draft including its envelope. Each tab keeps its own snapshot, keyed to the canonical local file path. Saving or discarding clears that tab’s active draft. Disabling the option leaves the existing copy available. Use **Delete draft** and confirm to remove it. Renaming or moving a file changes its lookup path. If host path access, secure hashing or storage is unavailable, use manual save.

## Outline and cell actions

Click **Outline** next to Find to show or hide the list. Hover over the button for a quick look. With at least 880 px available beside the file tree, notebooks with headings open with the outline docked on the left. The viewer remembers your choice when local storage is available. In narrower panels the outline floats over the notebook and closes when you jump, click outside or press Esc.

Use the arrows to fold sections. Filter Markdown headings and press Enter for the first match, or click any heading. The viewer expands the destination cell and briefly highlights the heading in blue. Scrolling updates the current entry without flashing the text. The outline includes unsaved edits and skips fenced code.

![The docked outline points to Saturday’s share and the matching heading is highlighted in blue](docs/outline.png)

Select a cell and click **…** for the actions menu.

- **Copy, cut and paste** with C, X and V in command mode. The clipboard stays inside this notebook page and leaves the system clipboard untouched. Pasting below keeps attachments and outputs and assigns a fresh ID when the format calls for one.
- **Run all above** and **Run all below** both exclude the selected cell. **Run selected and below** includes it. Each batch requires confirmation and stops on the first error. Empty and non-code cells are skipped.
- **Clear outputs** also resets execution counts. Clearing all outputs asks for confirmation. Both actions are undoable and keep kernel variables intact.

![Cell actions menu with clipboard, run range and clear output commands](docs/actions.png)

## Find, replace and complete Python

1. Click the magnifier or press **⌘F / Ctrl+F** with the viewer focused. Try `Saturday` in [Weekly orders](examples/weekly-orders.ipynb). There are five matches, including one in the saved output. Enter and Shift+Enter move forward and back. **Aa** toggles case sensitivity.
2. Search covers the current Markdown, code and raw sources, including unsaved edits, plus text outputs and tracebacks. The pencil selects a source match in the editor. Expand the arrow to replace literal text. An empty replacement deletes the match.
3. **Replace all** asks for confirmation and creates one undo step. It leaves outputs, attachments and metadata intact. Old results can become stale after edits. Replacement is unavailable in read-only files and during execution.

![Finding Saturday in Weekly orders with the replacement field expanded](docs/find.png)

In a Python cell, type `pr` to see suggestions automatically. Type `i` to narrow the list to `print`. Use ↑/↓ to select, **Tab** to accept and **Esc** to dismiss. Enter still inserts a newline. Suggestions use Python keywords, built-ins and names in the current cell. No kernel or network connection is needed.

![Python suggestions appear automatically after typing pr](docs/completion.png)

## Keyboard shortcuts

Select a cell and press Esc to leave the editor. In command mode use J/K or ↓/↑ to navigate, Enter to edit, A/B to insert code above/below, and M/Y to switch to Markdown/code. Ctrl+Enter runs in place, Shift+Enter advances. Execution still requires confirmation for a new kernel.

## One-prompt installation (candidate)

**v0.7.2 is unreleased.** The prompt below is for use after release. For now, [install v0.7.1 manually](#install-v071). Candidate testing requires an explicitly selected local archive and the [Agent installation guide](docs/install.md). Older releases lack the installer.

The candidate passed [preview and interaction checks on Apple Silicon](docs/plans/v0.7.2.md) after manual installation. The user opened the example manually and confirmed permission when the Agent requested that Codex reopen it. The remote marketplace query timed out during automatic installation checks.

> Follow the installation guide at https://github.com/MrLQQ/codex-jupyter-viewer to install and verify the latest Jupyter Viewer on this computer and open the example.

Start a local chat in the Codex desktop app. The Agent checks the desktop profile, marketplaces and existing installations. It reuses Node.js 22+ or asks before downloading an official binary into a private user directory. Downloads and writes may require approval. A first install needs no Git, npm or Python. Native Windows support remains experimental.

Check the separate results for the archive, installation, MCP service and desktop view. With the kernel off, look for the chart and saved **Saturday: 22.6%** in the Weekly orders copy. For permission prompts or the built-in preview, see [Open a notebook](#open-a-notebook). Repeating an enabled installation of the same version verifies it in place. Source conflicts, failed downloads and checksum mismatches stop the process and preserve the existing installation. Upgrades require confirmation and the previous directory. If recovery is incomplete, check the reported paths and registrations.

## Install v0.7.1

- **On macOS with Git**, skip the download and use the three commands below.
- **On Windows or macOS without Git**, download the release ZIP and its matching SHA-256 file from [the v0.7.1 release](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.7.1). Run `shasum -a 256 -c *.zip.sha256` on macOS. On Windows compare `Get-FileHash *.zip -Algorithm SHA256` with `Get-Content *.zip.sha256`. Verify before extracting. GitHub source archives have different hashes.

### macOS

With a compatible Codex CLI on your PATH, run the following in Terminal.

```sh
codex plugin marketplace add MrLQQ/codex-jupyter-viewer --ref v0.7.1
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

The launcher checks Homebrew, /usr/local/bin, the ChatGPT desktop bundle and PATH for Node.js. If `codex` is unavailable, the macOS build used for testing included a CLI at `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`. Substitute that path if present.

For a local install, extract the verified release ZIP into a permanent folder, including hidden files. From the folder containing `package.json`, replace the first command above with `codex plugin marketplace add "$PWD"`. Run the other two commands as shown.

If macOS `unzip` reports a write error on `tests/运行验收.ipynb` despite free space, try `ditto -x -k "viewer.zip" "viewer-files"` in the download folder. Replace `viewer.zip` with the actual ZIP name and use a fresh destination. Open the extracted folder containing `package.json` before registering the marketplace.

### Windows · experimental

Install Node.js 22+ and a compatible Codex CLI. Extract the verified release ZIP, including hidden files. Open PowerShell in the directory containing `package.json`. This creates a local marketplace tied to the current Node executable, without a shell launcher.

```powershell
$market = Join-Path $HOME "codex-notebooks-0.7.1"
node .\scripts\prepare-local.mjs "$market"
codex plugin marketplace add "$market"
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

Use a **new** directory and keep it in place. If Node moves, generate a fresh directory and update the local marketplace registration. The direct Git install above uses /bin/sh and is unsuitable for native Windows.

### Upgrade, roll back or uninstall

Save your work, close notebook tabs and keep the old installation folder. Check `codex plugin list --marketplace mrlqq-notebooks --json` first. For an existing installation from this dedicated marketplace, remove the plugin and its marketplace registration before switching to a different directory. Skip these commands for a first install or a different marketplace.

```sh
codex plugin remove codex-jupyter-viewer@mrlqq-notebooks
codex plugin marketplace remove mrlqq-notebooks
```

To upgrade, follow the install steps with the new folder. To roll back, repeat the removal and register the previous folder. On Windows reuse the existing prepared marketplace if Node has not moved. Check the installed version and reopen the notebook. To uninstall, stop after removal. Your notebooks and local drafts remain on disk.

### Open a notebook

Open a local copy of [Weekly orders](examples/weekly-orders.ipynb) in Codex. With the kernel off, check for the **Jupyter Viewer** outline and search controls, the chart and the saved result **22.6%**.

**File permission.** Codex may ask whether to let `codex-jupyter-viewer` open `.ipynb` files. Choose **Allow once** to try the plugin or **Always allow** to request ongoing access. You can also open the file in the built-in ChatGPT viewer.

**Viewer selection.** If you see the built-in preview, choose **Jupyter Viewer** in the upper-right download or **Open** menu, under the in-app viewers.

If reopening the tab after an upgrade still shows the old viewer, save your work, fully quit and reopen the desktop app, then check a fresh copy of the example. Leave the cache and installation in place.

- Double-click text or code to edit. Press Esc to preview and ⌘S or Ctrl+S to save. If another program changed the file, copy your edits before reloading. A conflict blocks the overwrite.
- Toggle the folder icon to search the nearest Git project or the notebook folder. Hidden names may appear. The host opens other files.
- To return to the original viewer, choose **Built-in** (内置) in the same menu.

## Run Python locally

**Only run trusted code.** Your code has your local file and network permissions. Tabs have separate variables, but kernels are not sandboxes. The working directory is the notebook’s physical parent folder. Opening a file does not execute any cells.

To create a dedicated environment, choose the commands for your system.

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

Already have Python? List absolute executable paths, one per line, in `~/.codex-jupyter-viewer/python-paths` (UTF-8). These come first, followed by the dedicated environment, global pyenv selections, active venv or Conda paths passed by the host, Conda’s environment list and uv-managed CPython directories. The viewer never searches the project for executables. To use a trusted project virtual environment, add its full Python path yourself. Discovery checks file availability only. If startup fails, check packages in the selected interpreter.

Click the kernel status to choose an interpreter for this tab. Switching to a different environment closes the current kernel and clears its variables. **Check dependencies** starts that Python to locate both kernel dependencies and up to 128 statically imported top-level modules. It runs no cells and installs no packages. Dynamic imports, project-local modules and version compatibility need separate verification. If kernel dependencies are missing, install them and check again.

Cell timings start when the execution request is sent to the kernel and exclude startup. They remain in the current page and are never written to the notebook.

Open [the execution demo](tests/运行验收.ipynb) and click **全部运行** (Run All). Verify the interpreter and folder, then confirm. Expect two progress lines, **42** and a table.

![Dark theme showing the project tree and a real Python kernel returning 42 and a table](docs/run.png)

Use ▶ for one cell or Shift+Enter to advance. Subsequent single cells reuse the session. Run All asks each time and stops on error. The square interrupts, the circular arrow restarts and the power button closes the kernel. Save to persist outputs.

## Limits and development

- nbformat 4, Python execution, static outputs. No interactive stdin, JavaScript widgets or remote image fetching. HTML tables are rebuilt from text.
- One cell can run for 120 seconds and produce up to 256 messages and roughly 2 MiB of serialized output. Idle kernels expire after about 15 minutes. Panel cleanup depends on host teardown notifications.
- For development use Node.js 22+, npm and Chrome. The installer tests use Python 3 to create ZIP fixtures before running with an empty PATH. Set `CHROME_PATH` or `CODEX_CLI` to override macOS defaults. Build in a separate checkout if your active marketplace uses this folder.

```sh
npm ci --ignore-scripts
npm test
# Optional full macOS integration suite with a trusted first Python candidate
VIEWER_KERNEL_TESTS=1 VIEWER_TIMEOUT_TEST=1 node --test tests/*.test.mjs
# Regenerate the README images
VIEWER_KERNEL_TESTS=1 PREVIEW_SCREENSHOT=docs/preview.png OUTLINE_SCREENSHOT=docs/outline.png KERNEL_SCREENSHOT=docs/run.png ACTIONS_SCREENSHOT=docs/actions.png node --test tests/viewer.test.mjs
SAVING_SCREENSHOT=docs/saving.png node --test tests/saving.test.mjs
# Three runs with 500 synthetic cells and 249 charts
node scripts/profile.mjs
```

The suite uses synthetic files and a temporary Codex profile. The real timeout case takes about two minutes. See [the checks](.github/workflows/check.yml) for the portable subset.

Maintainers can run `python3 scripts/package_release.py` from a clean Git checkout. This uses the Python standard library and Git to package committed files under `release/`. The filename includes the plugin version and commit ID.

Independent of OpenAI and Project Jupyter. Original code is licensed under [Apache-2.0](LICENSE). See [acknowledgements](NOTICE.md) and [bundled licenses](plugin/dist/THIRD_PARTY_NOTICES.txt).
