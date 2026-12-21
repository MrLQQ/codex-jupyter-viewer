# Privacy and local data · 隐私与本机数据

[English](#english) · [中文](#中文) · [Security / 安全反馈](SECURITY.md)

## English

**For sensitive notebooks, leave local drafts and autosave off.** To read saved results, keep the kernel off. Before sharing your screen, check the file tree, outputs and paths. This guide covers Jupyter Viewer. Codex, clipboard managers and code you run have their own data handling.

### Reading, copying and asking

- [Installation](README.md#one-prompt-installation) can contact release servers and configured marketplaces. If a source check warns, times out or returns an incomplete list, stop before changing the installation. Opening a web link in a cell can also contact the destination site.
- Codex supplies the selected file. Permission to open it and choosing **Jupyter Viewer** are separate steps. Opening renders saved content without running Python, fetching remote images or saving the notebook.
- **Project files** can open automatically on wide screens. The local service lists names, including hidden ones, under the nearest Git project or the notebook folder. Filtering can search subfolders. The tree can reveal paths even if you never open another file. The viewer may remember language and outline preferences in host storage.
- Cell copy and cut in command mode stay in the current page. **Copy code**, **Copy quote and question**, **Copy check request** and **Copy draft** use the system clipboard. Closing the tab does not clear clipboard history or synced copies.
- **Add to chat** lets you check a selection and optional question locally. Esc cancels before confirmation. **✓** shares the quote, question, filename, cell number and type, and source location with the host as a draft attachment. Check the composer before sending. The viewer uses the host’s current attachment group to retain earlier items. If an update is uncertain, check the draft before continuing.
- Check unsaved text, paths and secrets in the selection. Rendered Markdown uses visible text. Output quotes include the selected text only. The error shortcut uses the error type and first message line. **Quote current cell** explicitly includes the full current source. The viewer adds no absolute path, surrounding cells, other outputs or traceback by default.
- **Edit** checks the file locally. The service uses host-supplied thread and local launcher metadata to bind the panel and compares the file digest with the resource. It does not run the launcher or inspect the sandbox policy. When it cannot verify the local target, use **Edit source manually** if writable.
- **↑ sends immediately.** Full-path sharing starts off each time. Preview the path locally, then check the box to enable ↑. Checking the box alone sends nothing. It may include your username and folders. Sending shares that one path, cell ID, number, type, range, exact selection and instructions with the active Codex chat. The viewer does not add the resource URI, original composer text or attachments. It does not save the path choice to preferences, notebook drafts or logs. The chat can retain the request. Cancel before sending to keep it out of chat.
- The selection cannot restrict what Codex can change under the current chat’s permissions. The viewer never rolls back an external edit automatically. The viewer checks only the target notebook. On a notification or **Check changes**, it reads the file again. If the scope or update is uncertain, preserve your work and [review disk changes](README.md#review-changes-by-cell).
- Copying does not send a message or fill a chat draft. Paste and send separately if you choose. If clipboard access fails, select the preview and copy manually. A timeout leaves the result unknown. Check what you are pasting, including after a late copy. Clear sensitive entries using your clipboard manager’s controls.

### Saving, recovering and deleting

Both switches in **Save options** start off each time you open a file. Each applies to the current tab.

| Choice | What changes |
| --- | --- |
| **Keep local drafts** | After about 750 ms without edits, the viewer stores the full notebook as plaintext, including source, outputs and attachments. Wait for **Draft stored locally** before closing. A record including its wrapper can be at most 8 MiB. |
| **Autosave this notebook** | After about two seconds without edits, the viewer asks the host to write the original, including outputs. An open dialog delays autosave. Conflicts or write failures turn it off. |

Drafts live under `~/.codex-jupyter-viewer/drafts/`. Here `~` means your home folder. A hash of the resolved file path groups snapshots. It does not encrypt their contents. Moving or renaming a file can leave earlier drafts unlinked.

1. Reopen the same file and choose **Save options**. When drafts exist, use **Select a draft to preview** and check the time, short ID and contents. In a writable tab, click in the preview text box, select all and copy the raw JSON. Turning off drafts leaves existing copies in place. If storage fails, keep the tab open and preserve your edits before closing.
2. **For a lasting copy, save the preview text in a separate file and verify it before restoring.** **Restore to editor** requires a matching baseline and no pending edits or conflict. If the baseline differs, compare the separate copy with the current file.
3. After restoration, this tab manages the selected draft. Saving, successfully discarding edits, undoing back to the original contents or storing a newer draft after editing can remove it. Check the restored content before saving manually. Other snapshots can remain, including one preserved when you apply a review.
4. To delete just one draft, check its preview and choose **Delete draft**. Focus starts on **Cancel**. Check the time and short ID again, then choose **Confirm draft deletion** separately. Deletion cannot be undone. **Cancel** returns to the preview. Esc closes the dialog. Switching drafts or closing the dialog cancels a pending confirmation. Reopen the list to check the result. Never empty the parent folder.

Without host write access or a valid version, drafts are unavailable. When number precision is the only restriction and access still checks out, **View local drafts** lets you read the raw text and use **Copy draft** or copy it manually. You cannot restore or delete drafts there. Keep the original and drafts until a compatible host is available.

### When the file changes elsewhere

If a save fails, keep the tab open. Copy your edits to a safe location and check the host's permissions and file size limit. Do not assume a failed save created a draft.

**Review changes** turns off autosave and waits for pending writes. Compare whole cells, including outputs and attachments. **Apply to editor** changes this tab only. Check the result and save manually. Cancel leaves autosave off. Re-enable it manually only after resolving conflicts.

**Undo after applying a review** restores your earlier edits but keeps the newly reviewed disk version as the baseline. Saving now could overwrite external changes you wanted to keep. Open **Review changes** again and compare your edits with the disk version before saving. If the file changes again during review, choose **Check again**.

**Discard and reload** replaces edits only after a verified reload. If it fails, expand **Copy the full notebook text** and copy your edits somewhere safe before retrying. If access is lost or a version ID was reused for different contents, copy first, then reopen the file. A host must enforce version checks for changes the viewer has not observed.

### Python, variables and cleanup

- **Trust and check** starts the selected Python to check dependencies, without running a cell. Check the full path and link target first. **Approve creation and download** creates a dedicated environment and retrieves kernel packages and their required wheels from PyPI. Setup validates a temporary kernel. The viewer does not download Python or install packages inferred from your cells.
- Switching environments and the first execution require separate confirmation. Check the working folder and unsaved source before **Confirm run**. Subsequent single cells can reuse this kernel without another prompt. Code can read and write files and access the network with your user permissions, even when the notebook is read-only. A dedicated environment isolates packages only.
- **Variables** queries an existing idle kernel. The list shows names and types. Selecting an item requests a limited preview. Previews stay out of the notebook, drafts and chat. They can still reveal sensitive values on screen.
- **Stop** cancels unsent code and requests an interrupt for code already submitted. It cannot undo file or network effects. **Shut down kernel** clears live variables. Saved outputs remain. Do this before removing an environment.

[Uninstall or roll back](README.md#upgrade-roll-back-or-uninstall) after preserving work. Uninstalling leaves your notebooks and local drafts. Under `~/.codex-jupyter-viewer/`, inspect each location separately.

| Location | Before removing anything |
| --- | --- |
| `examples/`, `installs/`, `runtime/` | Check example copies for edits. Keep directories needed by an active installation or rollback. Remove only verified unused copies or runtimes. |
| `environments/` | Shut down affected kernels and wait for setup to exit. Check **Install location** and the directory contents. For a ready environment, the `id` in `environments/ready.json` must match the directory, and `<id>/.viewer-ready` must refer to the same file as that record. Only then remove that environment and its record. After interrupted setup, only remove known setup files from a location verified as incomplete and unreferenced. |
| `python-paths`, `venv/` | Preserve existing configuration and environments. Never empty the parent directory. |

**Stop cleanup** if you encounter a symbolic link or junction, a missing or inconsistent record for a ready environment, or anything unfamiliar. A directory name alone cannot establish ownership. Leave the files in place if unsure.

[Python setup and recovery](README.md#run-python-locally) · [Drafts and autosave](README.md#drafts-and-autosave) · [Report an ordinary issue](CONTRIBUTING.md#english)

## 中文

**处理敏感文件时，保持本机草稿和自动保存关闭。** 阅读已保存的结果无需启动内核。共享屏幕前先检查文件树、输出和路径。本文说明 Jupyter Viewer 的行为。Codex、剪贴板管理器和你运行的代码各自处理数据。

### 阅读、复制和提问

- [安装](README.zh-CN.md#一句话安装)可能访问发行包来源和已配置的市场。来源检查出现警告、超时或结果不完整时，请在更改安装前停止。点击单元格中的网页链接也可能访问目标网站。
- Codex 提供你选择的文件。允许插件打开文件和选择 **Jupyter Viewer** 是两个步骤。打开时只呈现已保存的内容，不启动 Python、不获取远程图片、不保存原件。
- 宽屏下「项目文件」可能自动展开。本地服务列出最近的 Git 项目或 Notebook 所在目录中的名称，可能包含隐藏文件。筛选会搜索子目录。即使没打开其他文件，文件树也可能露出路径。宿主允许时，查看器会在本地存储中记住语言和目录偏好。
- 命令模式下复制、剪切整格只在当前页面内有效。「复制代码」「复制引用与问题」「复制检查请求」「复制草稿」使用系统剪贴板。关闭标签页不会清除剪贴板历史或同步副本。
- 在「添加到对话」中先本地核对选区和可选问题，确认前按 Esc 可取消。点 **✓** 后，查看器将引用、问题、文件名、单元格序号和类型、来源位置交给宿主，作为对话草稿附件。查看器按宿主当前的附件分组保留已有条目。结果未知时先检查草稿。由你在 Codex 中决定是否发送。
- 核对选区中的未保存修改、路径与密钥。渲染后的 Markdown 引用可见文字，输出只取所选文字，报错快捷入口只取类型和消息首行。主动点「引用当前单元格」才会默认带上整格当前源码。查看器不额外附加绝对路径、相邻单元格、其他输出或堆栈。
- 点「编辑」后在本机核对文件。服务使用宿主传入的会话标识与本地启动器信息绑定面板，比较文件和资源的内容摘要。不会运行该启动器或解析沙箱策略。无法验证本地目标时，可写文件仍可选「手动编辑源码」。
- **↑ 会立即发送请求。** 完整目标路径选项每次默认关闭。先在本地预览，勾选本身不会发送。路径可能包含用户名和目录名。发送时，这一个路径、单元格 ID、序号、类型、范围、选区原文和指令会进入当前 Codex 对话。查看器不会附上资源 URI、原输入框文字或附件，不把路径选择记入偏好、Notebook 草稿或日志。会话可保留请求记录。要避免发送，请提前取消。
- 选区不能强制限制 Codex 在会话权限内的修改范围。查看器不会自动回滚外部修改。查看器只核对目标 Notebook，收到通知或点「核对改动」后重新读回。若无法确认改动范围或正文更新，请保留本地内容并[审阅磁盘修改](README.zh-CN.md#按单元格审阅修改)。
- 复制不会填入对话草稿或发送消息。是否粘贴、发送由你决定。剪贴板不可用时，选中预览手动复制。超时表示结果未知，复制仍可能稍后完成，粘贴时请核对内容。需要清理历史时，使用剪贴板管理器的清理功能。

### 保存、恢复和删除

「保存选项」中的两个开关每次打开文件时均默认关闭，只对当前标签页生效。

| 选项 | 数据去向 |
| --- | --- |
| 保留本机草稿 | 停止编辑约 750 毫秒后，以明文保存完整 Notebook，包括源码、输出和附件。关闭前等到显示「已保留本机草稿」。每份记录含封装信息最多 8 MiB。 |
| 自动保存原文件 | 停止编辑约 2 秒后，通过宿主将修改和输出写入原件。弹窗打开时暂缓，冲突或写入失败时关闭。 |

草稿位于 `~/.codex-jupyter-viewer/drafts/`，其中 `~` 表示用户主目录。插件按文件真实路径的哈希值区分草稿，内容没有加密。移动或重命名原件后，旧草稿可能不再关联。

1. 重新打开同一文件，进入「保存选项」。有草稿时，从「选择草稿以预览」中选一份，核对时间、短编号和内容。在可写页面，点入预览文本框，全选并复制 JSON 原文。关闭开关会保留已有副本。存储失败时先保留标签页，另行保存需要的编辑再关闭。
2. **需要长期保留时，恢复前先将预览原文另存为独立文件并核对。** 只有基准匹配、没有待保存修改或冲突时，才能「恢复到编辑器」。基准不符时，用独立副本与当前文件比对。
3. 恢复后，当前标签页接管所选草稿。保存、成功放弃修改、撤销回原始内容，或继续编辑并生成新稿，都可能清理这份草稿。核对恢复内容后再手动保存。其他副本可能仍在，包括应用审阅结果时保留的草稿。
4. 只删除一份时，先核对预览，再点「删除草稿」。焦点默认停在「取消」。再次核对时间和短编号后，单独选择「确认删除草稿」。删除无法撤销。点「取消」可返回预览，按 Esc 可关闭窗口。换稿或关闭窗口会取消待确认的操作。删除后重新打开列表核对，切勿清空父目录。

宿主未授权写入或缺少有效版本时，无法访问草稿。若只有数字精度受限且权限核验通过，可通过「查看本机草稿」阅读原文，点「复制草稿」或手动复制。此处不能恢复或删除。请保留原件和草稿，待宿主支持后再处理。

### 文件被其他程序修改时

保存失败时请保留标签页，先复制需要的修改，再检查宿主权限和写入大小限制。保存失败不代表已生成草稿。

「审阅修改」会关闭自动保存，等待已发出的写入结束。按整格核对内容，包括输出和附件。「应用到编辑器」只更新本页，核对后手动保存。取消后自动保存保持关闭，解决冲突后按需手动开启。

**撤销已应用的审阅**会恢复之前的编辑内容，仍以刚核对的磁盘版本为基准。此时直接保存可能覆盖希望保留的外部修改。请在保存前再次打开「审阅修改」，重新比对本地与磁盘内容。审阅期间文件又有变化时，点「重新核对」。

「放弃并重新加载」只在重载核验成功后才替换编辑。失败时展开「复制完整 Notebook 内容」，先复制到安全位置再重试。若权限失效或同一版本标识对应不同内容，先复制，再重新打开文件。查看器未观察到的变化仍依赖宿主执行版本校验。

### Python、变量和清理

- 「信任并检查」会启动所选 Python 检查依赖，不运行单元格。先核对完整路径和链接目标。「同意创建并下载」会创建专用环境，从 PyPI 下载内核包及必要的预编译依赖，并通过临时内核验证。插件不会下载 Python，也不会根据单元格里的导入自动安装业务包。
- 切换环境和首次执行分别确认。点「确认运行」前核对工作目录和未保存的源码。之后运行单格可复用内核，无需每次确认。即使原件只读，运行的代码也可用你的本机权限读写文件和访问网络。专用环境只隔离软件包。
- 「变量」查询已启动且空闲的内核。列表只显示名称和类型，选中后按需读取有限预览。预览不会写入 Notebook、草稿或对话，但屏幕上可能出现敏感值。
- 「停止」会取消尚未提交的代码，对已提交的代码请求中断，无法撤销已经发生的文件或网络操作。「关闭内核」清空运行时变量，已保存的输出仍在。移除环境前请先关闭相关内核。

保留工作后再[卸载或回退](README.zh-CN.md#升级回退和卸载)。卸载会保留原件和本机草稿。请逐项检查 `~/.codex-jupyter-viewer/` 下的内容。

| 位置 | 清理前检查 |
| --- | --- |
| `examples/`、`installs/`、`runtime/` | 先看示例副本有没有自己的修改。保留当前安装或回退仍要使用的目录，仅移除确认不再使用的副本或运行时。 |
| `environments/` | 关闭相关内核，等待准备进程退出。核对「安装位置」和目录内容。就绪环境的目录名须与 `environments/ready.json` 中的 `id` 一致，且 `<id>/.viewer-ready` 与该记录须指向同一文件。核实后才可移除该环境及其记录。准备中断时，先核实该位置确实未完成且没有就绪记录指向它，只清理可确认来自本次准备的文件。 |
| `python-paths`、`venv/` | 保留原有配置和环境，切勿清空父目录。 |

遇到符号链接或目录联接、就绪环境的记录缺失或不符、存在未知内容时，**停止清理**。不能只凭目录名判断归属。无法确认时，保留原处所有文件。

[Python 设置与恢复](README.zh-CN.md#在本机运行-python) · [草稿恢复和自动保存](README.zh-CN.md#草稿恢复和自动保存) · [报告普通问题](CONTRIBUTING.md#中文)
