# Jupyter Viewer for Codex

**English** · [简体中文](README.zh-CN.md) · [View the sample](examples/weekly-orders.ipynb) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Open, edit and save Jupyter notebooks (`.ipynb`) beside a local chat in the **Codex desktop app**. This independent community plugin displays saved charts, equations and outputs. **Reading and editing need no Python.** Saving requires write access from the host.

**Install the latest public stable release with one prompt** · Start a new local chat in the Codex desktop app and send this prompt.

```text
Follow the installation guide at https://github.com/MrLQQ/codex-jupyter-viewer to install and verify the latest Jupyter Viewer on this computer and open the example.
```

Preview requires a Codex desktop build with file viewers and Node.js 22+. Installation may ask you to approve downloads or writes. Windows support is experimental. [Requirements](#what-you-need) · [Manual installation](#install-v110) · [Verify installation](#one-prompt-installation) · [Troubleshooting](#troubleshooting)

**Which copy should I open?** In Codex, open the Weekly orders copy returned by this installation (`example`). Reopen that same path to recover drafts. Look for the bar chart, Saturday’s share formula and `Saturday: 22.6%` with the kernel off. Decide whether to grant file access if prompted. If the built-in preview appears, choose **Jupyter Viewer** from **Open**. If the request is queued, check the actual tab.

**Running code is a separate step.** Only run trusted code. Check the Python interpreter, working directory and unsaved source before confirming. Code can access files and the network with your permissions even in a read-only notebook. [Run and stop](#run-python-locally) · [Recover drafts](#drafts-and-autosave) · [Review changes](#review-changes-by-cell) · [Privacy and cleanup](PRIVACY.md#english)

![Weekly orders with a seven-day bar chart, Saturday’s share formula and the saved 22.6% result while the kernel is off](docs/preview.png)

Screenshots use a simulated host and synthetic data. Click the chart in the viewer to enlarge it.

<details>
<summary>Watch the 15-second walkthrough · Find, edit, undo, run and inspect a variable</summary>

**Preview runs no code.** To hide local paths, we cut the Python trust check and the separate **Confirm run** step from the recording.

**预览不会执行代码。** 为隐藏本机路径，演示剪去了本机 Python 的「信任并检查」和单独的「确认运行」步骤。

![Find Saturday, change the percentage precision, undo the edit, run the original code and inspect the fraction in share](docs/walkthrough.gif)

Recorded with synthetic orders in an isolated browser, a simulated host and a real local Python kernel. Waits are shortened. Desktop installation and file permissions are outside the recording. [Illustrated steps, review and recovery](docs/walkthrough.md#english)

</details>

[Illustrated steps](docs/walkthrough.md#english) · [Inspect variables](#inspect-variables) · [Ask Codex](#ask-codex) · [Upgrade, roll back or uninstall](#upgrade-roll-back-or-uninstall) · [Installation guide](docs/install.md)

## What you need

| Task | Requirements |
| --- | --- |
| Preview | A Codex desktop build with MCP App file entrypoints and Node.js 22+. The built viewer is included. |
| Edit and save | A writable, versioned resource supplied by the host. Manual save is the default. |
| Execute Python | A trusted local Python with `jupyter_client`, `ipykernel` and the packages used by your notebook. |

No browser extension, separate Jupyter server or npm install is required for normal use. The viewer follows the host language. Use **EN** or **中文** in the toolbar to switch without losing edits. If the host blocks storage, the choice lasts for this session.

See the [v1.1.0 release notes](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.1.0) for the desktop checks, operating systems, architectures, host versions and manual steps for this version. Automated tests and earlier desktop checks cover different environments.

| Platform | Automated test coverage | Desktop use and limits |
| --- | --- | --- |
| macOS | Kernel, drafts, local package and browser tests | Tested on Apple Silicon with the 0.7 previews, including find, replace, Python suggestions and the outline sidebar. Intel Macs are outside the supported scope. |
| Windows | Kernel, drafts, local installation and an upgrade test with a native file lock and simulated CLI | Experimental. Desktop installation, permissions, saving and rollback remain unverified. Use the PowerShell steps below. |
| Linux (Ubuntu) | Kernel, drafts and local package | Desktop integration unverified. |

Editing a long notebook reuses syntax highlighting and static output for unchanged cells. See [how we measured a 500-cell notebook](docs/plans/v0.9.1.md).

## Review changes by cell

Choose **Review changes** beside Save, or **Review disk changes** after a conflict. Compare your unsaved edits and the latest disk contents against the last save. Opening review turns off autosave and waits for any write already sent to the host. Press Esc to cancel and keep your edits. Autosave stays off until you turn it back on in **Save options**.

1. Use the summary to jump to conflicts. Local-only edits are kept by default. Decide which external changes to accept, including insertions, moves and deletions. When both sides changed a cell differently, choose **Keep my version** or **Use disk version**. Each choice includes the entire cell, including its outputs and attachments.
2. Check what each side will lose in the merge summary. Confirm file-level changes separately to keep the latest fields from disk. **Apply to editor** rechecks both versions and updates only the open tab. It runs no cells.
3. Check the result and save manually. One Undo restores your previous edits and retains the latest disk version for the next save. After Undo, review again before saving so you do not overwrite external changes you meant to keep. Saving checks the version again. If the file changes again, choose **Check again** and review your choices before saving.

If review cannot verify the file, copy your edits before checking again. **Discard and reload** replaces your edits only after the same file reloads successfully. If it fails, existing drafts stay intact and your latest edits remain in this tab, even with drafts off. Expand **Copy the full notebook text** and copy what you need before retrying or closing the tab. If permission or version checks block retry, reopen the file after copying.

If older cells lack unique matches or their order is ambiguous, copy what you need from each side and compare in a separate file. Without write permission or a valid version, you can review differences but cannot apply changes or open drafts. Only the [number precision safeguard](#drafts-and-autosave) allows read-only access to drafts when the host still grants write access. If the host reuses a version ID for different contents, saving and draft access stay blocked in this tab. Copy your edits before reopening the file. Changes the viewer has never observed still depend on the host enforcing the version check.

## Drafts and autosave

Open **Save options** beside the save icon in a writable notebook. Both switches start off for each tab. You can enable either one independently.

| Option | What happens |
| --- | --- |
| Keep local drafts | After 750 ms without changes the plugin stores a separate snapshot. Wait for **Draft stored locally** before closing. The original stays unchanged until saved. |
| Autosave this notebook | After 2 seconds without changes the plugin writes the notebook, including outputs, through the host. It pauses while dialogs are open and turns off after a write failure or conflict. |

**Number precision.** Since v0.8.2 the viewer preserves the original JSON spelling of unchanged numbers in files and drafts, including metadata, attachments and outputs. If the host cannot preserve those numbers, the affected file opens read-only or draft restoration stops. Keep the original and draft, update the host and reopen the file.

When number precision is the only reason a file is read-only, choose **View local drafts** beside the warning. Select a draft for this file to see its original JSON, then choose **Copy draft** or copy the text manually. You cannot restore, delete, edit or save in this mode. The host must still provide write access and a file version.

v0.8.1 could round numbers even when you edited an unrelated cell. An upgrade cannot recover lost digits. Compare any affected file or draft with a trusted backup or earlier revision and restore the original values in a separate copy.

Reopen the same path and choose **Save options**. If drafts exist, use **Select a draft to preview** to pick one by time and ID. In a writable tab, click inside the preview text box, select all and copy the raw JSON. You can do this before restoring. **Restore to editor** leaves the original untouched and switches off autosave. Check your edits, then save manually. If the loaded version or content differs from the draft’s base, you can view or copy the draft but cannot apply it. Resolve any unsaved edits first.

After recovery this tab manages the selected draft. Saving, successfully discarding edits, undoing back to the original contents or storing a newer draft can clear it. For a lasting copy, save and verify the draft text separately before restoring.

![Recovery controls in the actual viewer using synthetic data](docs/saving.png)

Drafts are **plaintext copies**, including code, attachments and outputs, under `~/.codex-jupyter-viewer/drafts`. Avoid enabling them for sensitive notebooks. The limit is 8 MiB per serialized draft including its envelope. Each tab keeps its own snapshot, keyed to the canonical local file path. Saving or discarding clears that tab’s active draft. Disabling the option leaves the existing copy available. Renaming or moving a file changes its lookup path. If host path access, secure hashing or storage is unavailable, use manual save.

To remove one draft, preview it and choose **Delete draft**. Focus starts on **Cancel**. Check the time and ID, then choose **Confirm draft deletion**. This permanently removes only the selected draft. Your cells, unsaved edits and original file stay intact.

**Using v0.8.2?** Back up important drafts first by copying their text to separate files and checking the copies. In that version, holding Enter or double-clicking **Delete draft** can delete the draft immediately. Press Esc to exit after previewing. Cell undo cannot recover deleted drafts.

## Outline and cell actions

Click **Outline** next to Find to show or hide the list. Hover over the button for a quick look. With at least 880 px available beside the file tree, notebooks with headings open with the outline docked on the left. The viewer remembers your choice when local storage is available. In narrower panels the outline floats over the notebook and closes when you jump, click outside or press Esc.

Use the arrows to fold sections. Filter Markdown headings and press Enter for the first match, or click any heading. The viewer expands the destination cell and briefly highlights the heading in blue. Scrolling updates the current entry without flashing the text. The outline includes unsaved edits and skips fenced code.

![The docked outline points to Saturday’s share and the matching heading is highlighted in blue](docs/outline.png)

Select a cell and click **…** for the actions menu.

- **Copy, cut and paste** with C, X and V in command mode. The clipboard stays inside this notebook page and leaves the system clipboard untouched. Pasting below keeps attachments and outputs and assigns a fresh ID when the format calls for one.
- **Run all above** and **Run all below** both exclude the selected cell. **Run selected and below** includes it. Each batch requires confirmation and stops on the first error. Empty and non-code cells are skipped.
- **Stop** cancels code that the viewer has not yet sent to the kernel. For submitted code it requests an interrupt. Side effects such as file writes cannot be undone. Before retrying, check the result and how many cells finished or never ran. In v0.9.0 the first cell could still run after you pressed Stop during startup.
- **Clear outputs** also resets execution counts. Clearing all outputs asks for confirmation. Both actions are undoable and keep kernel variables intact.

![Cell actions menu with clipboard, run range and clear output commands](docs/actions.png)

## Inspect variables

1. Open [Weekly orders](examples/weekly-orders.ipynb). The saved percentage is visible with the kernel off. To inspect the live calculation, review the code and [run the cell](#run-python-locally) if you trust it.
2. When the kernel is idle, open **Variables**. The list shows names and types only. Select `share` to see the fraction behind **22.6%**. A list such as `orders` has a type but no expandable contents.
3. Select an ordinary pandas DataFrame to see its dimensions and top-left sample. **Back to list** returns to the selected row. Use **Refresh** after running code, replacing a variable or letting a reference expire. Press Esc to close. Selecting the same table again reads its current sample, including in-place edits.

The viewer uses a fixed, read-only query in the current kernel. It never starts a kernel, runs a cell, imports pandas or adds to execution history to show a preview. It keeps previews out of notebook files, drafts and chat. Supported values include built-in numbers, booleans, strings and common NumPy scalars already loaded in the kernel. Custom objects and unsupported table layouts show a placeholder. If the kernel cannot handle the query, ordinary execution remains available.

Limits are 100 names, 20 rows × 10 columns, 200 characters per field and 64 KiB per complete response, including structure and escaping. A list can retain up to 1 MiB for names and scalar identity checks for about 60 seconds. Tables use weak references. If a value exceeds the budget, return to the list and select a smaller one. [Isolation and checks](docs/plans/v0.8.2.md) apply within the app. The host identifies the file and cannot distinguish another tab of the same file presenting a complete copy of the original session credentials.

## Ask Codex

1. Drag across code, rendered Markdown or static text output in one cell. In the source editor you can also select with Shift and the arrow keys. **Alt+F10** focuses the selection actions. Use Tab to move between them and Esc to dismiss. Reselect to change the quote.
2. Choose **Add to chat**. Check the source and optionally ask a question. Short visible selections stay highlighted. Expand **Review selected text** to check the quote. For example, select `sum(orders)` in [Weekly orders](examples/weekly-orders.ipynb) and ask “Why sum the orders?” For the entire source, select a cell and choose **Cell actions → Quote current cell**. The error shortcut includes just the error type and first message line, even when folded.
3. On hosts with native groups, **✓** adds an attachment to the current chat draft and closes the confirmation once the host verifies the addition. Check the file, cell and question. Remove individual items in the composer and send from Codex when ready. If the result is unknown, check the draft before adding anything again. When safe attachment updates are unavailable, choose **Copy quote and question** and paste it yourself, or select the preview and copy manually.

Read-only files also support quotes. Check for unsaved changes, sensitive outputs and paths before confirming. See [Privacy](PRIVACY.md#english) for what is shared and how to handle clipboard data.

### Edit a selection with Codex

1. Select text in saved code or in the source editor and choose **Edit**. Short selections stay highlighted. Check the filename, cell and line. Expand **Review selected text** to see the quote and exact range. If the quote is already visible in full, expand **Show exact range**. The offsets count UTF-16 units from zero within the cell and exclude the end position. Enter your instructions.
2. **↑ sends a separate request to the current Codex chat immediately.** Codex uses the chat’s permissions and approvals. It may change content outside your selection. Review the target path and check **Send this file’s full path this time only**. It starts unchecked for every request. Your username and folder names may enter the chat. Press Esc to cancel before sending. Direct editing pauses if the viewer cannot verify the local chat on this machine, the file, a unique cell ID, write access or the version. Save or [review disk changes](#review-changes-by-cell) first and select again. In writable notebooks you can also **Edit source manually**. Locate the source yourself for rendered Markdown and outputs.
3. **Request sent** indicates host acknowledgement only. Check the chat if delivery is unknown to avoid sending twice. Sending turns off autosave. The viewer does not write the edit or run cells. It reads the file again on a resource update notification. Without a notification, choose **Check changes**. After a safe update in this tab, **Notebook updated automatically** indicates a notification and **Notebook checked and updated** indicates a manual check. Saved outputs may be stale.
4. The viewer compares only this notebook’s before and after versions. It cannot verify intent or monitor other files. Changes outside the selection and an outdated panel can both be flagged. Keep your local work and choose **Review changes** to compare versions. If verification fails, check again or open review. The viewer never rolls back automatically. Save manually after applying a review. Version conflicts block overwriting.

Independent delivery, preservation of draft text and attachments, in-place updates and host undo still need desktop verification on ordinary notebook panels. Read [Privacy](PRIVACY.md#english) before sharing sensitive content.

## Find, replace and complete Python

1. Click the magnifier or press **⌘F / Ctrl+F** with the viewer focused. Try `Saturday` in [Weekly orders](examples/weekly-orders.ipynb). There are five matches, including one in the saved output. Enter and Shift+Enter move forward and back. **Aa** toggles case sensitivity.
2. Search covers the current Markdown, code and raw sources, including unsaved edits, plus text outputs and tracebacks. The pencil selects a source match in the editor. Expand the arrow to replace literal text. An empty replacement deletes the match.
3. **Replace all** asks for confirmation and creates one undo step. It leaves outputs, attachments and metadata intact. Old results can become stale after edits. Replacement is unavailable in read-only files and during execution.

![Finding Saturday in Weekly orders with the replacement field expanded](docs/find.png)

In a Python cell, type `pr` to see suggestions automatically. Type `i` to narrow the list to `print`. Use ↑/↓ to select, **Tab** to accept and **Esc** to dismiss. Enter still inserts a newline. Suggestions use Python keywords, built-ins and names in the current cell. No kernel or network connection is needed.

![Python suggestions appear automatically after typing pr](docs/completion.png)

## Keyboard shortcuts

Select a cell and press Esc to leave the editor. In command mode use J/K or ↓/↑ to navigate, Enter to edit, A/B to insert code above/below, and M/Y to switch to Markdown/code. Ctrl+Enter runs in place, Shift+Enter advances. Execution still requires confirmation for a new kernel.

## One-prompt installation

The Agent follows the [installation guide](docs/install.md) for the latest public stable release and checks the desktop profile, all marketplaces and existing installations. It reuses Node.js 22+ or asks before downloading an official binary into a private user directory. A first install needs no Git, npm or Python. Native Windows support remains experimental.

Check the separate results for the archive, installation, MCP service and desktop view. With the kernel off, look for the chart and saved **Saturday: 22.6%** in the Weekly orders copy. For file permission and viewer selection, see [Open a notebook](#open-a-notebook). An enabled installation of the same version from the same source is verified in place. Failed downloads and checksum mismatches preserve the existing installation. Upgrades require confirmation and the previous directory. If recovery is incomplete, check the reported paths and registrations.

**Slow marketplace checks.** During automatic or manual preflight, allow up to 240 seconds (4 minutes) for each full `codex plugin list --available --json` query. The marketplace list and plugin or marketplace changes still have a 60-second limit each. Installation, verification and recovery can require several separate checks. Let the current operation finish without starting another copy. A timeout or incomplete result cannot establish that a plugin is absent. A missing `marketplaceSource` is allowed only for an unrelated market that independently passes [all source checks](docs/install.md#2-只读预检). The target and any conflicting entries require complete source information.

In an [Apple Silicon desktop check](docs/plans/v0.7.2.md), the full remote marketplace query timed out after 60 seconds. The cause is unknown. Automatic installation stopped. Resolve any incomplete checks and repeat them before proceeding. After manual installation, the user opened the example manually and granted file access on reopen. Preview and interaction checks passed. The public v0.7.2 package passed first installation and repeat verification in an isolated profile. Those checks did not cover installation and opening the example from a single prompt in a fresh desktop chat.

## Install v1.1.0

Use the ZIP, checksum and guide from the same public release tag.

**Before manual installation**, [check all sources](docs/install.md#2-只读预检). Use the desktop CLI and profile to run `codex plugin marketplace list --json` and `codex plugin list --available --json` both in the original workspace and in a folder without project configuration. Check every marketplace for the plugin and verify the source of any existing registration. On a conflict, timeout, warning, incomplete results or inconsistent views, stop and preserve the current installation. Resolve the issue and repeat the checks. The commands below are for a clean first install. For existing installations, see [Upgrade, roll back or uninstall](#upgrade-roll-back-or-uninstall).

For the previous stable release, see the [v1.0.0 guide](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v1.0.0/README.md#install-v100) and [release files](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.0.0).

For older versions, see the [v0.7.2 manual instructions](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.2/README.md#install-v072) and [release files](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.7.2), or the [v0.7.1 manual instructions](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.1/README.md#install-v071) and [release files](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v0.7.1). The same source checks apply. v0.7.1 supports manual installation only.

- **On macOS with Git**, use the three commands below after the checks pass. No ZIP download is required.
- **On Windows or macOS without Git**, download the release ZIP and its matching SHA-256 file from [the v1.1.0 release](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.1.0) into an empty folder. Run `shasum -a 256 -c *.zip.sha256` on macOS. On Windows compare `Get-FileHash *.zip -Algorithm SHA256` with `Get-Content *.zip.sha256`. Verify before extracting. GitHub source archives have different hashes.

### macOS

With a compatible Codex CLI on your PATH, run the following in Terminal.

```sh
codex plugin marketplace add MrLQQ/codex-jupyter-viewer --ref v1.1.0
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

The launcher checks Homebrew, /usr/local/bin, the ChatGPT desktop bundle and PATH for Node.js. If `codex` is unavailable, the macOS build used for testing included a CLI at `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`. Substitute that path if present.

For a local install, extract the verified release ZIP into a permanent folder, including hidden files. From the folder containing `package.json`, replace the first command above with `codex plugin marketplace add "$PWD"`. Run the other two commands as shown.

If macOS `unzip` reports a write error on `tests/运行验收.ipynb` despite free space, try `ditto -x -k "viewer.zip" "viewer-files"` in the download folder. Replace `viewer.zip` with the actual ZIP name and use a fresh destination. Open the extracted folder containing `package.json` before registering the marketplace.

### Windows · experimental

Install Node.js 22+ and a compatible Codex CLI. Extract the verified release ZIP, including hidden files. Open PowerShell in the directory containing `package.json`. This creates a local marketplace tied to the current Node executable, without a shell launcher.

```powershell
$market = Join-Path $HOME "codex-notebooks-1.1.0"
node .\scripts\prepare-local.mjs "$market"
codex plugin marketplace add "$market"
codex plugin add codex-jupyter-viewer@mrlqq-notebooks
codex plugin list --marketplace mrlqq-notebooks --json
```

Use a **new** directory and keep it in place. If Node moves, generate a fresh directory and update the local marketplace registration. The direct Git install above uses /bin/sh and is unsuitable for native Windows.

### Upgrade, roll back or uninstall

Save your work, close notebook tabs and keep the old installation folder. [Check all sources](docs/install.md#2-只读预检) and confirm the installation comes from this dedicated marketplace. Stop on unknown sources, conflicts or incomplete checks. Run these commands only to uninstall or to switch directories once you can restore the previous installation.

```sh
codex plugin remove codex-jupyter-viewer@mrlqq-notebooks
codex plugin marketplace remove mrlqq-notebooks
```

To upgrade, follow the install steps with the new folder. To roll back, repeat the removal and register the previous folder. On Windows reuse the existing prepared marketplace if Node has not moved. Check the installed version and reopen the notebook. To uninstall, stop after removal. Your notebooks and local drafts remain on disk.

If Windows reports a locked file during upgrade, back up edits and close the relevant tabs and programs. Keep the previous folder. Once the lock is released, check the registration, verify the previous version with its guide and repeat the preflight checks.

### Open a notebook

Open the `example` path returned by the installer in Codex. If you edited an earlier copy, the new one will be in a different folder. For a manual installation, save and open your own copy of [Weekly orders](examples/weekly-orders.ipynb). With the kernel off, check for the **Jupyter Viewer** outline and search controls, the chart and the saved result **22.6%**.

**File permission.** Codex may ask whether to let `codex-jupyter-viewer` open `.ipynb` files. Choose **Allow once** to try the plugin or **Always allow** to request ongoing access. You can also open the file in the built-in ChatGPT viewer.

**Viewer selection.** If you see the built-in preview, choose **Jupyter Viewer** in the upper-right download or **Open** menu, under the in-app viewers.

If reopening the tab after an upgrade still shows the old viewer, save your work, fully quit and reopen the desktop app, then check a fresh copy of the example. Leave the cache and installation in place.

- Double-click text or code to edit. Press Esc to preview and ⌘S or Ctrl+S to save. A conflict blocks the overwrite. [Review the changes by cell](#review-changes-by-cell) before saving again.
- Toggle the folder icon to search the nearest Git project or the notebook folder. Hidden names may appear. The host opens other files.
- To return to the original viewer, choose **Built-in** (内置) in the same menu.

## Run Python locally

**Only run trusted code.** Your code has your local file and network permissions. Tabs have separate variables, but kernels are not sandboxes. The working directory is the notebook’s physical parent folder. Opening a file does not execute any cells.

1. Click the kernel status or request your first run. Review the source, full path and link target before choosing **Trust and check**. This starts Python to locate both kernel packages and up to 128 statically imported top-level modules. It runs no cells. Both kernel packages must pass the check. Missing and unverified application modules appear as separate warnings. Neither warning blocks confirmation or installs packages. Check dynamic imports, local modules and version compatibility separately.
2. If the list is empty, choose **Specify Python manually** and review the absolute executable path, or scan again. Selection applies to this tab. You can also copy a check request and paste it into Codex yourself. Reading and editing remain available. The viewer never downloads Python.
3. If `jupyter_client` and `ipykernel` are present, use the interpreter without downloading or reinstalling anything. If either is missing and the interpreter supports environment creation, select **Create dedicated environment**. Review the base interpreter, target and source, then select **Approve creation and download**. The viewer requests only these packages and required dependencies as wheels from official PyPI. Notebook imports never become install requests.
4. Review the result after creation, installation and a temporary kernel startup and shutdown check. Confirm execution separately. Switching clears variables and is disabled while running. A confirmed switch checks the new kernel before closing the old one. Cancel or press Esc to stop preparation. If setup fails, check permissions, disk space, connectivity and wheel availability, or select a prepared local Python manually.

If you stop the first run before the cell is sent, wait for the cancellation message. Open **Python environment** to choose another trusted interpreter directly. Confirm the switch, then confirm the first run separately. Switching runs no cells.

Discovery checks existing `~/.codex-jupyter-viewer/python-paths` entries first, then the legacy `venv`, a ready dedicated environment, global pyenv selections, active venv or Conda paths, Conda’s environment list and uv-managed CPython. No path file edits are needed. Specify project interpreters yourself.

**Stopping setup** · Use Cancel or Esc. On Windows, each setup runs in a separate Job Object. If Windows cannot enable this protection, setup stops before creating the environment or downloading packages. You can still read notebooks or select an existing Python manually. On macOS and Linux, forcibly killing the setup worker can leave child processes running.

**Interrupted setup** · Cancellation, failure or interruption can leave a non-empty directory that uses disk space. The viewer keeps it in place and blocks selection. Approving a retry uses a new directory. Find the previous **Install location** under `~/.codex-jupyter-viewer/environments/<id>/`. After setup has stopped, check that no `ready.json` in the parent refers to that ID. Remove only files you know came from that attempt. If unsure, leave them in place. Never clear the parent folder.

**Removal** · Close kernels using the dedicated environment. Under `~/.codex-jupyter-viewer/environments/`, verify that the `id` in `ready.json` matches the directory shown during setup. Stop if you see a symlink, junction, missing or inconsistent record, or unfamiliar content. A directory name alone cannot establish ownership. Once verified, remove only the matching record and directory. Do not move the environment, delete its parent or remove unfamiliar files. Keep existing interpreters, legacy environments, settings and drafts.

Cell timings start when the execution request is sent to the kernel and exclude startup. They remain in the current page and are never written to the notebook.

Confirm a run of the last cell in a copy of [Weekly orders](examples/weekly-orders.ipynb). When the kernel is idle, open **Variables** and select `share` to see the value before rounding. [Follow the illustrated steps](docs/walkthrough.md#english).

![Weekly orders after a real Python run, with Saturday at 22.6%, the kernel idle and the result unsaved](docs/run.png)

To try multiple cells, open [the separate execution example](tests/运行验收.ipynb) and click **Run All**. Verify the interpreter and folder, then confirm. Expect two progress lines, **42** and a table.

Use ▶ for one cell or Shift+Enter to advance. Subsequent single cells reuse the session. Run All asks each time and stops on error. The square interrupts, the circular arrow restarts and the power button closes the kernel. Save to persist outputs.

## Troubleshooting

- **Installation stopped at preflight.** [Check all sources](docs/install.md#2-只读预检). Keep the existing installation if a check warns, times out or returns incomplete results. Resolve the cause before retrying.
- **Source text or an old viewer appeared.** Check [file access and viewer selection](#open-a-notebook) separately. After an upgrade, save your work, restart the app and try a fresh copy.
- **Saving is blocked.** Keep the tab open and copy your edits before checking permissions or [reviewing disk changes](#review-changes-by-cell). See [backup and cleanup](PRIVACY.md#english) for drafts and dedicated environments. Stop cleanup if you find links, inconsistent records or unfamiliar files.

Use only sanitized examples for [ordinary issues and contributions](CONTRIBUTING.md#english). There is currently no private vulnerability reporting channel. Keep vulnerability details, secrets, private files and chats out of public reports. See [security and feedback](SECURITY.md#english).

## Limits and development

- nbformat 4, Python execution, static outputs. No interactive stdin, JavaScript widgets or remote image fetching. HTML tables are rebuilt from text.
- One cell can run for 120 seconds and produce up to 256 messages and roughly 2 MiB of serialized output. Idle kernels expire after about 15 minutes. Panel cleanup depends on host teardown notifications.
- For development use Node.js 22+, npm and Chrome. The installer tests use Python 3 to create ZIP fixtures before running with an empty PATH. Set `CHROME_PATH` or `CODEX_CLI` to override macOS defaults. Build in a separate checkout if your active marketplace uses this folder.

```sh
npm ci --ignore-scripts
npm test
# Optional full macOS integration suite with a trusted first Python candidate
VIEWER_KERNEL_TESTS=1 VIEWER_TIMEOUT_TEST=1 node --test tests/*.test.mjs
# Capture test screenshots for local inspection in a separate checkout
mkdir -p test-results
VIEWER_KERNEL_TESTS=1 PREVIEW_SCREENSHOT=test-results/preview.png ASK_EXAMPLE_SCREENSHOT=test-results/ask-codex.png OUTLINE_SCREENSHOT=test-results/outline.png KERNEL_SCREENSHOT=test-results/run.png ACTIONS_SCREENSHOT=test-results/actions.png node --test tests/viewer.test.mjs
SAVING_SCREENSHOT=test-results/saving.png node --test tests/saving.test.mjs
# Three runs with 500 synthetic cells and 249 charts
node scripts/profile.mjs
```

The suite uses synthetic files and a temporary Codex profile. The real timeout case takes about two minutes. See [the checks](.github/workflows/check.yml) for the portable subset.

Maintainers can run `python3 scripts/package_release.py` from a clean Git checkout. This uses the Python standard library and Git to package committed files under `release/`. The filename includes the plugin version and commit ID.

Independent of OpenAI and Project Jupyter. Original code is licensed under [Apache-2.0](LICENSE). See [acknowledgements](NOTICE.md) and [bundled licenses](plugin/dist/THIRD_PARTY_NOTICES.txt).
