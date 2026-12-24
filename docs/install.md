# Install Jupyter Viewer · Agent 安装指南

**v1.1.0** · 适用于 Codex 桌面端的本地对话。安装最新版时先按第 1 节锁定公开稳定版，再使用该标签下的指南。手动安装见[中文](../README.zh-CN.md#安装-v110)或[英文](../README.md#install-v110)。上一版请参阅 [v1.0.0 配套指南](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v1.0.0/docs/install.md)。旧版请参阅 [v0.7.2 配套指南](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.2/docs/install.md)。v0.7.1 仅支持[手动安装](https://github.com/MrLQQ/codex-jupyter-viewer/blob/v0.7.1/README.zh-CN.md#安装-v071)。手动安装也须先完成全部来源预检。

[v1.1.0 发行说明](https://github.com/MrLQQ/codex-jupyter-viewer/releases/tag/v1.1.0)列出本版桌面实测范围。参阅[示例操作图解](walkthrough.md#中文)和[隐私与清理](../PRIVACY.md#中文)。

用户只需在本地新对话中说一句话。

> 请按 https://github.com/MrLQQ/codex-jupyter-viewer 的安装指南，在本机安装并验证最新版 Jupyter Viewer，打开示例。

请使用用户的语言回复。Agent 负责以下操作，不要求用户自己运行命令。只读取必要的配置项，隐藏其他插件、个人路径和凭证。禁止修改系统 PATH、宿主、其他市场、Python 环境、草稿或个人 Notebook。不要更改文件关联、运行单元格、关闭或重启应用。

安装验证只需检查示例副本。不要替用户点 ✓ 添加附件、勾选发送完整路径或点 ↑ 请求 Codex 编辑。

**Python 单独授权**　插件安装、升级及打开示例均不准备 Python。仅在用户主动请求运行环境时，引导其使用[内核状态和环境检查](../README.zh-CN.md#在本机运行-python)。安装插件的许可不包含创建环境、下载依赖、切换或执行的许可。

## 1. 先确认这台机器与目标版本

1. 从固定仓库 `MrLQQ/codex-jupyter-viewer` 查最新公开稳定 Release 的元数据，排除草稿和预发布。记录同一个 `vX.Y.Z` 标签、提交和资产名，读取该标签的 `docs/install.md`。缺少配套指南、安装程序或资产时停止，说明缺失项。不要把主分支指南套在旧包上。此时不下载 ZIP 或运行时。
2. 确认是用户要使用的本地桌面会话。云端、远程执行器或无法确定目标机器时，请用户在本机桌面新建本地对话重试。
3. 优先检查当前桌面提供的 CLI（如 `CODEX_APP_RUNTIME_CLI_PATH`），再检查应用包和系统已安装的 CLI。以可信绝对路径运行 `--version` 和帮助，确认支持下列 JSON 查询及插件、市场的 add/remove。若不兼容，提示更新桌面端或选择其配套 CLI。不要替换系统 CLI。
4. 从桌面宿主的配置位置或正在运行的本地 app-server 使用的状态目录核对 CLI 的实际 `CODEX_HOME`（未设置时通常为用户目录下的 `.codex`）。核对用户、活动 profile、工作区及覆盖插件/市场的设置。对已有安装，交叉核对桌面与 CLI 所见来源、缓存、版本和启用状态。仅在内置路径相同、默认目录存在或另起一个隔离进程查询成功时，仍不足以确认。无法核实时停止写入，提示从目标桌面本地对话重试并核对配置位置。

## 2. 只读预检

在原工作区和不含项目配置的中性目录中，使用相同的 CLI、用户及配置查询。以下 `codex` 均指上一步确定的绝对路径。不要在刚解压的包内判断用户注册状态。

```text
codex plugin marketplace list --json
codex plugin list --available --json
```

**等待与进度**　手动预检和 Agent 都按单条命令计时。仅完整的 `codex plugin list --available --json` 最多等待 240 秒（4 分钟）。`codex plugin marketplace list --json` 及安装器的插件、市场变更命令仍为每条 60 秒。预检、变更前后核实及恢复可能各自重新查询，全程可能超过 4 分钟。每次都要取得新的完整回执，不复用旧清单，不自动重试。

若能观察到同一条全目录查询持续 60 秒，提示一次“仍在核对所有插件来源，本次查询最多等待 4 分钟，请勿重复启动。”只有明确处于写入前，才可说明尚未改动安装。安装器同步运行，结束时只输出一份 JSON。若只知道安装程序仍在运行，说明正在等待安装或恢复结果，不猜测具体阶段。外层工具应继续等待同一进程，为多次查询、升级和恢复留足时间，不要按单条命令的限时终止整个流程。

**逐项核对**　两个目录都要检查退出码、标准错误和完整 JSON。核对 `marketplaces`、`installed`、`available` 三个数组，包括未安装项。按市场名、规范根目录、来源及插件 ID 比对两次结果，核对版本、安装和启用状态。查找所有名为 `codex-jupyter-viewer`、ID 属于该插件或使用目标市场的条目。不要只筛选 `mrlqq-notebooks`，不要以显示名称认定来源。

市场记录必须有 `name` 和规范的绝对 `root`。默认核对 `marketplaceSource` 的来源类型和实际来源。目标市场、同名插件和任何可能冲突的记录都必须有完整且一致的来源信息。**只有无关市场记录省略了整个 `marketplaceSource` 键**时，Agent 才可按以下步骤只读核实。缺键本身不能证明市场由宿主管理或值得信任。

1. 确认两处全量查询均成功、无警告、清单完整一致。核实该市场与目标不同，解析 `root` 的真实路径，确认与目标市场和插件路径不相同、互不包含，也不通过链接指向同一位置。
2. 在本机只读核对宿主受管目录及原始 `<root>/.agents/plugins/marketplace.json`。根目录须与宿主记录相符，清单必须可读，市场名称须一致。根据宿主提供的管理信息和当前生效的注册信息，独立确认该目录由宿主管理，且该市场没有显式注册。仅凭目录名或缺键推断均无效。
3. 交叉检查原清单和两处 `installed`、`available`，确认该市场没有同名插件或其他冲突。只核对必要信息，不输出其他市场内容、个人路径或凭据。仅当上述条件全部满足，才允许这一处省略。显式的 `null`、空值、格式异常、其他必需字段缺失或任一项无法核实，均停止写入。

**失败处理**　已能确定跨来源冲突时优先报告冲突。否则分别说明查询超时、CLI 执行失败、警告或清单不完整。即使退出码为零，警告、残缺结果或两个视图不一致也必须停止。不要把超时认定为登录失效或插件未安装。若已开始变更，按第 4 节核对 `transaction.changes` 和 `transaction.recovery`。恢复检查也必须重新获取完整清单，无法确认时保留现场并报告恢复未核实，不再自行更改注册。

[v0.7.2 桌面实测](plans/v0.7.2.md)曾遇到远程市场全量查询在 60 秒后超时，原因未定。预检失败时不得缩小查询范围、改用手动安装或切换版本来绕过检查。排查后从本节开头重新核对所有来源。

检查目标 ID `codex-jupyter-viewer@mrlqq-notebooks`、市场实际注册来源、真实路径、市场和插件清单、版本、启用状态及缓存。只凭两个名字和版本相同无法确认同源。对来源不明的手动安装保留原状，请用户核实原始安装来源。下表从上到下判断，冲突优先。

| 发现 | 操作 |
| --- | --- |
| 有其他同名来源、同名市场冲突、更新版本、预览版、无法识别的目录或查询不完整 | 停止，说明冲突或缺失的证据，不删除、切换或降级 |
| 已禁用 | 保持禁用，询问是否由用户在桌面插件设置中启用，确认后重新检查 |
| 同源同版已启用 | 仅验证，复用原安装和有效运行时，不重复注册、覆盖或下载 |
| 同源同版市场已注册、插件缺失 | 验证注册、清单和文件后只补装缺失插件 |
| 同源旧正式版 | 展示版本变化、重载影响和恢复办法，用户同意且旧版可恢复时才升级 |
| 无安装且无冲突 | 准备首次安装 |

## 3. 先准备 Node.js，再运行安装程序

- 先核对已有本地市场固定的 Node 路径，再检查插件专用目录、用户已安装的 Node、桌面自带运行时及可信 PATH。macOS 可检查 Homebrew、/usr/local/bin 和 ChatGPT.app 的 Contents/Resources/node，Windows 检查原生 node.exe。跳过项目内、临时解压或不明来源的程序。不要运行插件启动脚本来探测版本。
- 逐个用绝对路径执行 `node -p "JSON.stringify([process.versions.node,process.platform,process.arch,process.execPath])"`。要求能实际启动、主版本至少 22、真实可执行路径可持久使用。已固定的运行时失效时明确报告，普通验证不得重写市场。只预览不需要 Git、Python、npm 或源码构建。
- 全部不可用时，先显示具体版本、官方地址、安装位置和移除方法，征得用户明确同意。建议说明“仅为查看器下载 Node.js，存放在用户目录的 .codex-jupyter-viewer/runtime/ 下。卸载依赖它的插件后可单独移除该版本目录，保留草稿和其他环境。”拒绝就停止。
- 同意后仅用系统工具检测系统与原生架构，选择 [Node.js 官方发行目录](https://nodejs.org/dist/) 中一个受支持的 22+ LTS 确切版本。macOS 使用 darwin-arm64 或 darwin-x64 的 tar.gz，Linux 使用 linux-arm64 或 linux-x64 的 tar.xz，原生 Windows 使用 win-arm64 或 win-x64 的 zip。无法确定架构或缺少对应包就停止，不运行安装器或远程脚本。
- 从同一版本目录下载压缩包及 SHASUMS256.txt 到全新临时目录。macOS 使用 curl、shasum -a 256、tar，Ubuntu 使用 curl、sha256sum、tar，Windows 使用 PowerShell 的 Invoke-WebRequest、Get-FileHash -Algorithm SHA256、Expand-Archive。按完整文件名精确匹配唯一一条 64 位十六进制摘要。下载、匹配或校验失败就停止，仅清理本次临时文件。
- 校验一致后解压到用户专用目录下全新的 `node-vX.Y.Z-平台-架构` 目录，保留原目录结构。用其中的 bin/node 或 node.exe 重新验证版本、架构和路径。禁止覆盖已有目录。全过程不依赖预装的 Node.js。

### 无 Node.js 时的系统工具操作

以下是给 Agent 核对的本地操作。只在已明确获准时把 `approved` 设为 `yes`。用官方目录中的确切版本（如 `v24.X.Y`，将 X、Y 替换为数字）设置 `version`。用系统信息确定 `platform` 和 `arch`。在全新空临时目录执行，失败即停止，成功后保留专用运行时并清理本次临时下载。不要直接执行从网络返回的脚本。

macOS / Ubuntu 使用独立 sh 进程。若遇到同名目标，停止并核实已有运行时，不合并目录。

```sh
set -eu
[ "${approved:-}" = yes ] || exit 2
case "$platform" in
  darwin) suffix=tar.gz ;;
  linux) suffix=tar.xz ;;
  *) exit 1 ;;
esac
case "$arch" in arm64|x64) ;; *) exit 1 ;; esac
printf '%s\n' "$version" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'
name="node-$version-$platform-$arch"
file="$name.$suffix"
url="https://nodejs.org/dist/$version"
curl -fsS -o "$file" "$url/$file"
curl -fsS -o SHASUMS256.txt "$url/SHASUMS256.txt"
expected=$(awk -v file="$file" '$2 == file {print $1}' SHASUMS256.txt)
if [ "$platform" = darwin ]; then
  actual=$(shasum -a 256 "$file")
else
  actual=$(sha256sum "$file")
fi
[ "$expected" = "${actual%% *}" ] || exit 1
base="$HOME/.codex-jupyter-viewer"
[ ! -L "$base" ] && [ ! -L "$base/runtime" ] || exit 1
mkdir -p "$base/runtime"
target="$base/runtime/$name"
mkdir "$target"
tar -xf "$file" -C "$target" --strip-components 1
"$target/bin/node" -p "JSON.stringify([process.versions.node,process.platform,process.arch,process.execPath])"
```

原生 Windows 使用独立 PowerShell 进程，检查用户专用目录及其父目录不是重解析点。使用原生系统架构，不能按 32 位终端的进程架构猜测。

```powershell
$ErrorActionPreference = "Stop"
if ($approved -ne "yes") { exit 2 }
if ($version -notmatch '^v\d+\.\d+\.\d+$' -or $arch -notin "arm64","x64") { throw "Invalid Node build" }
$name = "node-$version-win-$arch"
$file = "$name.zip"
$url = "https://nodejs.org/dist/$version"
Invoke-WebRequest "$url/$file" -OutFile $file
Invoke-WebRequest "$url/SHASUMS256.txt" -OutFile SHASUMS256.txt
$records = @(Get-Content SHASUMS256.txt | Where-Object { ($_ -split '\s+')[1] -ceq $file })
if ($records.Count -ne 1 -or ($records[0] -split '\s+')[0] -ne (Get-FileHash $file -Algorithm SHA256).Hash) { throw "Node checksum mismatch" }
$base = Join-Path $HOME ".codex-jupyter-viewer\runtime"
$target = Join-Path $base $name
if (Test-Path -LiteralPath $target) { throw "Existing Node directory" }
Expand-Archive -LiteralPath $file -DestinationPath .\unpacked
New-Item -Type Directory -Path $base -Force | Out-Null
[IO.Directory]::Move((Join-Path $PWD "unpacked\$name"), $target)
& (Join-Path $target "node.exe") -p "JSON.stringify([process.versions.node,process.platform,process.arch,process.execPath])"
if ($LASTEXITCODE) { throw "Node runtime failed" }
```

检查最终输出与所选版本、平台、架构相符且主版本 ≥22，再继续。

## 4. 锁定并校验插件发行包

1. 只选第 1 节锁定标签的两个 Release 资产，名称必须为 `codex-jupyter-viewer-X.Y.Z-<提交前12位小写十六进制>.zip` 和同名追加 `.sha256`。核对标签指向的提交，禁止自动生成的源码包、混用标签及直接执行网络响应。优先复用上次校验过的同版文件。在用户目录 `.codex-jupyter-viewer/releases/` 下为新下载创建独立目录，保留 ZIP 和校验文件供下次验证，每次从重新校验的 ZIP 解压到全新的临时目录，禁止执行历史解压目录中的脚本。
2. 用第 3 节的系统下载和摘要工具核对原始 ZIP。校验文件只能有一条记录，必须为计算出的 SHA-256、两个空格和完整文件名。中断、歧义、校验不符均停止，保留已有安装，只清理本次失败下载。不要用 git clone、npm 或 Python。
3. 校验后确认归档只含与 ZIP 同名的根目录，没有绝对路径、路径穿越或链接。仅解压到新目录，保留隐藏文件。macOS 用 ditto -x -k，Ubuntu 用 unzip，Windows 用系统 tar.exe。检查 .agents/plugins/marketplace.json 的唯一插件来自 ./plugin，市场为 mrlqq-notebooks。检查 package.json、plugin/.codex-plugin/plugin.json 的名称为 codex-jupyter-viewer，版本与标签相同。核对 plugin/dist 下 server.mjs、viewer.html、kernel.py 和许可证，scripts 下 install.mjs、prepare-local.mjs、check-release.mjs、verify-install.mjs，以及本指南和 examples/weekly-orders.ipynb 均存在且属于同一包。缺任一项都不要运行包内程序。
4. 用第 3 节实测过的 Node 绝对路径运行下列命令。所有路径替换成真实绝对路径，参数分开传递。Windows 用 PowerShell 调用运算符 & 运行 node.exe，不能调用 /bin/sh。保留桌面会话的工作目录、用户和配置环境。安装器用系统 /usr/bin/unzip 或 Windows 系统 tar.exe 逐项核对解压内容。

```text
"<node>" "<解压根目录>/scripts/install.mjs" --cli "<桌面 CLI>" --codex-home "<已确认的配置目录>" --archive "<完整 ZIP 路径>" --tag "vX.Y.Z"
```

### 旧版升级与恢复

先展示两版 CHANGELOG、缓存切换影响和恢复路径。仅在用户明确确认升级后，才取同一项目仓库中原版本的 ZIP 和配套摘要。

- **新版安装包**须满足第 4 节全部检查。只运行新版安装程序。
- **旧版恢复包**只按第 4 节第 1、2 项核对旧版标签、提交、文件名和 SHA-256。保留原 ZIP，给新版安装命令追加 `--upgrade-from "<旧版 ZIP 绝对路径>"`。安装器读取包内旧市场清单、插件清单、运行文件及适用的启动配置，核对现有市场和缓存。v0.7.1 不含新版指南和安装器，旧包无需这些文件，也不执行旧包的程序。

保留用户的旧本地目录。若旧版通过 Git 安装，必须先说明 CLI 移除 Git 市场会删除它管理的检出目录。只接受本仓库、固定正式标签、提交匹配、工作树干净的托管检出。提前保留已校验的旧版 ZIP，确认 Git 和网络可用，恢复时按原标签重新注册。未验证的来源、无法恢复的注册方式、当前固定 Node 与所用运行时不一致均应停止，保留原配置，提示核实手动安装记录。

安装器只在用户的 .codex-jupyter-viewer/installs/ 下为新市场分配独立目录。安装失败时查看 transaction 的 before、created、changes、recovery，重新查询确认状态。如未恢复，向用户展示残留路径、注册项及恢复方式。只在确认归属后移除本次新增注册，重新注册保留的旧市场（Git 来源需使用报告中的原地址和 --ref，离线时保留旧 ZIP 待网络恢复），原来已安装才补装插件。不得直接替换整个 config.toml，禁止删除上级目录、其他市场、草稿或个人文件。

## 5. 验证并打开示例

按 JSON 逐项回复，分别标为通过、失败或未验证，附原因。退出码 1 表示准备或安装流程中断，2 表示安装已核实但服务未通过或无法查询。退出码 0 仍需要桌面观察。任何阶段失败都不要反复卸载重装。

- `release` 验证 ZIP、配套摘要、版本、清单与实际文件。
- `installed` 验证当前配置下市场来源、插件 ID、版本、启用状态和缓存。保留原市场路径和本次结果用于恢复。
- `service` 用同一 CLI 和配置启动临时查询进程。核对 MCP 服务属于目标插件、工具加载无误、open_notebook 提供 .ipynb 文件入口、资源与包内 viewer.html 完全一致。宿主不支持查询、首次需授权或查询超时，标为未验证，说明如何在桌面核对。
- `desktop` 由 Agent 在用户实际桌面单独确认。安装器只返回本地 `example` 路径。v1.1.0 的默认副本位于用户目录下的 `.codex-jupyter-viewer/examples/1.1.0/weekly-orders.ipynb`，请以本次返回的路径为准。已有副本内容不同会另建副本，不覆盖。

示例中的[变量查看练习](../README.zh-CN.md#查看变量)供用户日后自行选择。安装验证保持内核关闭，不执行示例，不为预览安装或导入 pandas。

Windows 仍为实验性支持。若升级预检报告文件被占用，先备份未保存的编辑、关闭相关标签和占用文件的程序。不要强删缓存或旧目录。解除占用后，用原版安装包和指南复验原版，再重新预检并确认升级。若已开始变更，先核对 `transaction.recovery` 和实际注册状态，不确定时停止。

若 `service.status` 为 `failed`，停止打开示例并报告原因。升级时安装器会尝试恢复原市场、版本和启用状态，按 `transaction.recovery` 报告结果。首次安装、续装或仅验证时保留已安装状态，提示排查服务。若为 `unverified`，保留当前版本，不回退，说明待授权、查询超时或宿主能力限制，提供手动核实方式。

确认当前桌面与刚验证的安装属于同一配置。使用宿主提供的文件面板打开能力（如 open_in_codex，target.type 为 file，path 使用返回的 example 绝对路径）请求打开示例副本。不要启动外部 Jupyter 服务、执行单元格或通过读取源码判断桌面结果。实际观察查看器里的柱状图、已保存的 **Saturday: 22.6%**、内核关闭，并操作标题目录或查找以确认可交互。全部确认后才报告桌面预览和交互通过。

分别记录打开请求、文件授权、查看器选择和实际预览结果。`queued` 只表示请求已提交。配置保留插件 ID 也不能证明宿主自动选择了查看器或已记住授权。无法确认的项目标为未验证。

需要人工操作时，返回可点击的本地示例链接和**一个**与当前画面对应的下一步。

- **文件打开授权。** 若 Codex 询问是否允许 `codex-jupyter-viewer` 打开 `.ipynb` 文件，由用户自行选择「允许一次」或「始终允许」。用户也可以选择「在 ChatGPT 查看器中打开」。不得代选持续授权、改写偏好或绕过提示。等待授权时保留待确认状态。
- **查看器选择。** 若文件已经在内置查看器中显示，且用户希望使用插件，提示从文件面板的「打开」菜单选择 Jupyter Viewer。
- **无法观察桌面。** 请用户确认实际看到的面板和最后一次人工操作。若仍显示旧版，按下节处理。

### 安装成功后仍显示旧版

升级或切换来源后，桌面端可能仍在使用旧服务。若手动选择后偏好仍指向旧插件 ID，或无法区分新旧面板，将实际加载版本标为未验证。不要反复改写偏好、清空缓存或终止进程。提示用户保存工作，自行完全退出并重新打开桌面端。

重开后用全新示例副本验证。核对当前面板所用服务的插件 ID 和安装版本，或核实桌面服务进程的实际缓存路径。临时查询进程的结果只证明服务可加载。确认预览和交互后，关掉示例标签再打开，检查查看器及原有偏好是否保持正常。
