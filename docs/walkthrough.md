# Weekly orders · 每周订单

[English](#english) · [简体中文](#中文) · [Notebook](../examples/weekly-orders.ipynb) · [Installation / 安装](install.md)

**Preview runs no code.** The [15-second recording](walkthrough.gif) omits **Trust and check** and the separate **Confirm run** step to hide local paths.

**预览不会执行代码。** [15 秒演示](walkthrough.gif)剪去了本机 Python 的「信任并检查」和单独的「确认运行」步骤，以免显示本机路径。

## English

We used the viewer in an isolated browser with a simulated host, synthetic orders and a real local Python kernel. The recording skips waits. It does not show desktop installation, file permissions or viewer selection. [Open a copy in Codex](../README.md#open-a-notebook) to follow along.

### From a saved chart to a live variable

1. With **Kernel off**, look for the outline. On a narrow screen or if you hid it earlier, click **Show outline** next to Find. Select **Saturday’s share** in the outline. The chart, formula and saved output already show that 42 of 186 orders arrived on Saturday.
2. Open **Find**, enter `Saturday` and press Enter to advance to the second match. Close Find. In a writable copy, double-click the last code cell and change `:.1%` to `:.2%`. Press Esc and choose **Undo**. Check that the code shows `:.1%` again. Editing leaves the previous output on screen.

![The outline highlights Saturday’s share above the original code and saved 22.6%](outline.png)

3. To try a real run, review the code, interpreter and working folder. Only run trusted code. It can access your files and the network. Choose **Run cell**. If asked, **Trust and check** starts Python to check dependencies. Choose **Confirm run** separately to execute the cell.
4. When Python is idle, compare `Saturday: 22.6%` with **Variables** → **share**. The list shows names and types first. Selecting the variable reveals the fraction `42 / 186`. Close the dialog and choose **Shut down kernel** to clear live variables. The recording leaves the notebook unsaved.

![The selected float share has value 0.22580645161290322](share.png)

### Recover a note and compare a disk change

These two screenshots show a separate exercise. In **Save options**, turn on **Keep local drafts** only for a non-sensitive copy. Add `# Check Sunday next` to the last cell and wait for **Draft stored locally**. Reopen the same unchanged file. In **Save options**, choose **Select a draft to preview** when drafts are available. Click in the preview, select all and copy the text. Save and verify a separate file before restoring if you need a lasting copy. **Restore to editor** gives the current tab control of the draft and turns off autosave.

![The draft preview includes the Sunday note and the saved result. Restore to editor is available.](saving.png)

Now suppose another editor changed the same cell on disk to `:.2%`. **Review changes** shows both versions. **Keep my version** retains the note but drops the external change. **Use disk version** keeps the new precision but drops the note. To keep both, copy the note first, apply the disk version, then add the note back.

![Cell 3 has one conflict. The local note and the disk change appear side by side before selection.](review.png)

**Apply to editor** changes only this tab. In this example we kept the local version without writing to disk. Check the result before saving manually. Undo retains the latest disk version as the baseline, so compare again before saving. [Draft retention and cleanup](../PRIVACY.md#english) · [Review and recovery](../README.md#review-changes-by-cell)

## 中文

演示在隔离浏览器中录制，使用模拟宿主、合成订单和真实本地 Python 内核。已缩短等待时间。桌面安装、文件授权和选择查看器的步骤未入镜。可在 [Codex 中打开示例副本](../README.zh-CN.md#初次打开)跟随操作。

### 从已保存的图表到运行中的变量

1. 内核未启动时，找到标题目录。窄屏或之前隐藏过目录时，先点「查找」旁的「展开目录」。点击目录中的「周六占比」。文件中已有图表、公式和结果。全周 186 单，其中周六 42 单。
2. 打开「查找」，输入 `Saturday`，按 Enter 移到第二个匹配项。关闭查找栏。在可写副本中双击最后一格代码，把 `:.1%` 改为 `:.2%`。按 Esc 后点击「撤销」，核对代码已还原为 `:.1%`。编辑时画面中仍是之前的输出。

![左侧目录定位到周六占比，正文高亮标题，下方可见原代码和已保存的 22.6%](outline.png)

3. 如需实际运行，请先核对源码、解释器和工作目录。只运行可信代码，它能访问你的文件和网络。点击「运行单元格」。若出现提示，「信任并检查」会启动 Python 检查依赖。另行点击「确认运行」后才会执行本格。
4. 等到 Python 空闲，打开「变量」。列表先显示名称和类型，点选 `share` 后即可对照 `42 / 186` 的小数值与 `Saturday: 22.6%`。退出弹窗，点击「关闭内核」清空运行时变量。演示中未保存 Notebook。

![点选浮点变量 share 后显示 0.22580645161290322](share.png)

### 恢复一行备注，再比对外部修改

下图来自单独的练习。请用不含敏感信息的副本，在「保存选项」中开启「保留本机草稿」。在最后一格追加 `# Check Sunday next`，等到显示「已保留本机草稿」。重新打开未变动的同一文件。进入「保存选项」，有草稿时在「选择草稿以预览」中选一份。点入预览框，全选并复制原文。如需长期保留，恢复前先另存并核对副本。点击「恢复到编辑器」后，当前标签页接管所选草稿，自动保存关闭。

![本机草稿预览中可见关于周日的备注和已保存的输出，下方可选恢复到编辑器](saving.png)

假设另一个编辑器把磁盘上的同一格改成 `:.2%`。打开「审阅修改」即可对照两侧。「保留我的版本」会保留备注、舍弃外部改动。「使用磁盘版本」会保留新精度、舍弃备注。若两处都要保留，先复制备注，应用磁盘版本后再补回备注。

![第 3 格有一处冲突，左侧增加备注，右侧修改百分比精度，等待用户选择](review.png)

「应用到编辑器」仅更新当前标签页。示例选择了本地版本，未写回磁盘。实际使用时请核对结果再手动保存。撤销后仍以最新磁盘版本为基准，保存前请重新比对。[草稿保留与清理](../PRIVACY.md#中文) · [审阅与恢复](../README.zh-CN.md#按单元格审阅修改)
