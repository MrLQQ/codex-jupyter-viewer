import { createContext, useContext } from 'react';

export type Language='zh'|'en';
export const Locale=createContext<Language>('zh');
const key='codex-jupyter-viewer.language';
export function initialLanguage(locale?:string):Language {
  try {
    const saved=localStorage.getItem(key);
    if (saved==='zh'||saved==='en') return saved;
  } catch { /* Opaque host frames may block storage. */ }
  return (locale||navigator.language).toLowerCase().startsWith('zh')?'zh':'en';
}
export function remember(language:Language) {
  try {localStorage.setItem(key,language);} catch { /* Use the session preference. */ }
}

// Only UI messages pass through this catalog. Keep notebook text and output intact.
const en:Record<string,string>={
  '查找':'Find','查找内容':'Find text','替换为':'Replace with','没有匹配项':'No matches',
  '区分大小写':'Match case','上一个匹配':'Previous match','下一个匹配':'Next match',
  '显示替换':'Show replace','隐藏替换':'Hide replace','替换':'Replace','全部替换':'Replace all',
  '输出（只读）':'Output (read-only)','源码':'Source','确认替换':'Confirm replacement',
  '替换源码中的 # 个匹配项？':'Replace # matches in cell sources?',
  '保留已有输出。可一次撤销全部替换。':'Saved outputs will be preserved. Undo all replacements in one step.',
  '编辑匹配项':'Edit match',
  '标题目录':'Outline','筛选标题':'Filter headings','关闭':'Close','无标题':'Untitled',
  '收起目录':'Hide outline','展开目录':'Show outline','固定目录':'Pin outline','清空标题筛选':'Clear heading filter',
  '展开章节':'Expand section','折叠章节':'Collapse section','没有 Markdown 标题':'No Markdown headings',
  '没有匹配的 Markdown 标题':'No matching Markdown headings','单元格操作':'Cell actions',
  '请先选择单元格':'Select a cell first','复制单元格':'Copy cell','剪切单元格':'Cut cell','粘贴到下方':'Paste below',
  '向 Codex 提问':'Ask Codex','就此报错向 Codex 提问':'Ask Codex about this error',
  '仅在本地预览。请核对密钥和路径，复制后自行粘贴到 Codex 对话。':'Local preview only. Check for secrets and paths before copying. Paste the text into Codex yourself.',
  '你的问题':'Your question','可补充希望 Codex 解答的问题':'What would you like to ask? (optional)',
  '引用单元格源码':'Cell source reference','引用报错摘要':'Error summary','移除引用':'Remove reference',
  '引用内容已变化，请移除引用或取消后重新选择。':'The source changed. Remove the reference or cancel and select it again.',
  '复制预览':'Copy preview','复制提问':'Copy question','正在复制…':'Copying…','选中全文':'Select all',
  '无法访问剪贴板，请手动复制预览文本。':'Clipboard unavailable. Copy the preview manually.',
  '复制超时，结果未知。请检查剪贴板，或手动复制预览文本。':'Copy timed out. Check the clipboard or copy the preview manually.',
  '已复制，请粘贴到 Codex 对话中。':'Copied. Paste the text into Codex.',
  '已复制单元格，可按 V 粘贴到下方。':'Cell copied. Press V to paste below.',
  '清除当前格输出':'Clear cell outputs','清除全部输出':'Clear all outputs',
  '清除所有代码格的输出和执行序号？':'Clear all outputs and execution counts?','确认清除':'Confirm clear',
  '运行上方所有格':'Run all above','运行下方所有格':'Run all below','从当前格运行到末尾':'Run selected and below',
  '仅运行当前格上方的代码':'Run only the code above this cell','仅运行当前格下方的代码':'Run only the code below this cell',
  '执行耗时':'Execution time','Python 环境':'Python environment','选择 Python 环境':'Choose Python environment',
  '切换环境会关闭当前内核并清空变量。':'Switching environments will close the current kernel and clear variables.',
  '使用此环境':'Use environment','检查中…':'Checking…','检查依赖':'Check dependencies','已检查':'Checked',
  '仅启动所选 Python 检查模块，不运行单元格。请使用可信解释器。':'Starts the selected Python to locate modules without running cells. Only use a trusted interpreter.',
  '未找到模块':'Missing modules','所检查的模块均可找到。':'All checked modules were found.',
  '请在所选环境安装内核依赖后重新检查。':'Install kernel dependencies in this environment and check again.',
  '仅检查前 128 个导入模块。':'Only the first 128 imported modules were checked.',
  '环境检查失败，请核对解释器路径或重新选择环境。':'Check failed. Verify the Python path or choose another environment.',
  '保存选项':'Save options','自动保存':'Autosave','自动保存原文件':'Autosave this notebook',
  '仅当前标签页。停止修改 2 秒后写入，包括运行结果。冲突或失败时停止。':'This tab only. Save after 2 seconds of inactivity, including outputs. Stops on conflicts or errors.',
  '保留本机草稿':'Keep local drafts',
  '本次打开期间，将完整内容以明文暂存至 ~/.codex-jupyter-viewer/drafts，单份上限 8 MiB。关闭开关不会删除已有副本。':'Store full plaintext copies in ~/.codex-jupyter-viewer/drafts for this session. Limit 8 MiB per copy. Turning this off leaves existing copies in place.',
  '本机草稿':'Local drafts','选择草稿以预览':'Select a draft to preview','草稿内容':'Draft contents',
  '恢复到编辑器':'Restore to editor','删除草稿':'Delete draft','等待自动保存…':'Waiting for autosave…',
  '已保留本机草稿，原文件尚未保存。':'Draft stored locally. The original file has unsaved changes.',
  '文件版本已改变，只能查看或复制草稿。':'File version changed. View or copy this draft only.',
  '请先保存或放弃当前修改。':'Save or discard the current edits first.',
  '草稿存储不可用，仍可保存原文件。':'Draft storage unavailable. You can still save this notebook.',
  '未能清理本机草稿，请在保存选项中重试。':'Could not remove the local draft. Retry in Save options.',
  '草稿写入失败，已暂停。请手动保存原文件。':'Draft writing failed and was paused. Save the notebook manually.',
  '草稿读取失败，请重新打开保存选项。':'Could not read draft. Reopen Save options.',
  'Notebook 工具栏':'Notebook toolbar','项目文件':'Project files','原图':'Original image','关闭图片':'Close image',
  '图片不可用':'Image unavailable','放大 ':'Zoom in on ','复制代码':'Copy code','已复制':'Copied','请选中复制':'Select to copy',
  '单元格输出':'Cell output','该输出没有可预览的静态内容。':'No static preview available.',
  '运行单元格':'Run cell','运行此格':'Run this cell','附件':'Attachment','单元格 ':'Cell ',
  '展开':'Expand ','折叠':'Collapse ','运行':'Run','无法显示单元格':'Unable to display cell',
  '这个 Notebook 暂无单元格。':'This notebook has no cells yet.',
  '正在重新加载…':'Reloading…','宿主未返回文件内容。':'The host returned no content.',
  '无法打开 Notebook':'Cannot open notebook','读取失败':'Read failed','正在读取 Notebook…':'Loading notebook…',
  '请选择 .ipynb 文件。':'Choose an .ipynb file.','无法连接宿主。请从 Codex 文件树打开 .ipynb。':'Host unavailable. Open an .ipynb from the Codex file tree.',
  '文件为空或 JSON 格式损坏。':'The file is empty or contains invalid JSON.',
  '需要 nbformat 4 格式的 Notebook。':'This viewer requires nbformat 4.',
  '第 # 个单元格格式无效。':'Cell # is malformed.',
  '此单元格包含附件，转为代码会丢失附件。':'Converting this cell to code would remove its attachments.',
  '此代码格有运行记录，转换类型会丢失记录。':'Changing the cell type would remove its execution history.',
  '目录读取失败，请刷新重试或用 ⌘P 打开文件。':'Cannot read this folder. Refresh or use Quick Open.',
  '当前宿主未提供打开文件功能，请用 ⌘P。':'This host cannot open files. Try Quick Open.',
  '未能打开文件，请检查文件是否存在或使用 ⌘P。':'Check that the file exists or use Quick Open.',
  '项目文件树':'Project file tree','调整文件树宽度':'Resize file tree','筛选文件':'Filter files','筛选文件…':'Filter files…',
  '清空筛选':'Clear filter','定位当前文件':'Reveal current file','刷新':'Refresh','链接':'Link','打开中…':'Opening…',
  '正在读取…':'Loading…','没有匹配的文件':'No matching files','仅显示部分结果，请缩小范围。':'Partial results. Narrow your search.',
  '单元格源码':'Cell source','运行期间单元格内容已更改或删除，未写入旧结果。':'Cell changed or deleted during execution. Its result was discarded.',
  '超出宿主写入上限（# 字节），未保存。':'Save failed. The host limit is # bytes.',
  '保存失败，修改仍在当前页。请检查文件权限后重试。':'Save failed. Your changes remain in this tab. Check write permissions.',
  '正在保存，请稍后切换。':'Wait for the save to finish.','当前文件尚未保存，请先保存或放弃修改。':'Save or discard your changes before switching files.',
  '保存':'Save','保存 (⌘S)':'Save (⌘S)','撤销':'Undo','重做':'Redo','代码':'Code',
  '宿主未提供写入权限或文件版本标识':'The host did not provide write access or a file version.',
  '只读':'Read only','保存中…':'Saving…','未保存':'Unsaved','已保存':'Saved',
  '磁盘文件已改变，已阻止覆盖。请先复制需要保留的修改。':'File changed on disk. Save blocked. Copy your edits before reloading.',
  '修改仅在当前页，关闭前请保存。':'Changes are in this tab. Save before closing.',
  '放弃并重新加载':'Discard and reload','知道了':'Dismiss','确认操作':'Confirm action','删除第 # 个单元格？':'Delete cell #?',
  '放弃当前修改并重新加载？':'Discard changes and reload?','此操作可以撤销。':'You can undo this action.',
  '尚未保存的内容将丢失。':'You will lose unsaved changes.','取消':'Cancel','确认删除':'Delete cell','放弃修改':'Discard changes',
  '单元格类型':'Cell type','原始文本':'Raw','上移':'Move up','下移':'Move down','删除':'Delete',
  '完成编辑':'Finish editing','完成编辑 (Esc)':'Finish editing (Esc)','完成':'Done','编辑单元格 ':'Edit cell ','编辑':'Edit',
  '无法连接内核服务。':'Cannot reach kernel service.','内核因空闲已关闭。':'Kernel closed after inactivity.',
  '准备中…':'Preparing…','无法准备 Python 环境。':'Cannot prepare Python.',
  '待运行单元格已更改或删除，已停止队列。':'Queued cell changed or deleted. Queue stopped.',
  '重启中…':'Restarting…','运行中 #/#':'Running #/#','运行中…':'Running…',
  '第 # 个代码格执行失败，已停止队列。':'Code cell # failed. Queue stopped.',
  '内核运行失败。':'Kernel execution failed.','全部运行':'Run all','停止':'Stop','中断当前格并停止队列':'Interrupt cell and stop queue',
  '正在中断…':'Interrupting…','重启内核':'Restart kernel','等待确认':'Awaiting confirmation',
  'Python 空闲':'Python idle','内核未启动':'Kernel off','关闭内核':'Shut down kernel',
  '关闭内核，结束运行并清空变量':'Shut down kernel and clear variables','运行本机 Python':'Run local Python',
  '重启内核并清空所有变量？':'Restart kernel and clear all variables?',
  '按顺序运行 # 个代码格？':'Run all code cells in order (#)?','在本机运行此单元格？':'Run this cell locally?',
  '代码可使用你的本机权限读写文件、访问网络。请只运行可信代码。同一标签内的后续单格运行会复用此内核。':'Code can read and write files and access the network with your permissions. Only run trusted code. Later single cells in this tab reuse this kernel.',
  'Python 解释器':'Python interpreter','工作目录':'Working directory',
  '空闲 15 分钟后回收，变量会清空。单格最长运行 120 秒。':'Variables are cleared after 15 idle minutes. Each cell can run for 120 seconds.',
  '使用当前页面的代码，包括未保存的修改。遇到错误即停止。':'Runs the current code, including unsaved edits. Stops on error.',
  '确认重启':'Restart','确认运行':'Confirm run',
  '内核已退出或启动失败，请检查所选环境的 jupyter_client 和 ipykernel。':'Kernel stopped or could not start. Check jupyter_client and ipykernel in the selected environment.',
  '运行超时，已关闭内核。请重新运行。':'Execution timed out. The kernel closed. Run again.',
  '未找到支持的 Python 环境，仍可预览和编辑。':'Python unavailable. Preview and editing still work.',
  '未找到支持的 Python 环境，仍可预览和编辑。请先安装 jupyter_client 和 ipykernel，再在 ~/.codex-jupyter-viewer/python-paths 中指定解释器绝对路径。':'Python unavailable. Preview and editing still work. Install jupyter_client and ipykernel and add the absolute interpreter path to ~/.codex-jupyter-viewer/python-paths.',
  '无法验证当前 Notebook 路径，未启动 Python。':'Notebook path could not be verified. Python did not start.',
  '解释器与会话不匹配。':'Interpreter does not match this session.','当前内核正在运行。':'Kernel busy.',
  '会话已失效，请重新确认运行环境。':'Session expired. Confirm the environment again.',
  '执行任务不匹配。':'Execution ID mismatch.','执行会话已失效。':'Execution session expired.',
  '请先停止运行或重新连接内核。':'Stop execution or reconnect first.','会话不存在或与当前文件不匹配。':'No session for this file.'
};
function english(message:string) {
  if (Object.hasOwn(en,message)) return en[message];
  const numbers=message.match(/\d+/g);
  if (!numbers) return message;
  const pattern=message.replace(/\d+/g,'#');
  return Object.hasOwn(en,pattern)?en[pattern].replace(/#/g,()=>numbers.shift()!):message;
}
const chinese=(message:string)=>message;
export const useT=()=>useContext(Locale)==='en'?english:chinese;
