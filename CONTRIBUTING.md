# Contributing · 贡献指南

[English](#english) · [中文](#中文)

## English

### Report an ordinary issue or suggest a change

Use [GitHub Issues](https://github.com/MrLQQ/codex-jupyter-viewer/issues) only for public, sanitized feedback. You can prepare an ordinary report offline using the [issue template](.github/ISSUE_TEMPLATE/feedback.md). For a suspected vulnerability, stop here and read [Security](SECURITY.md#english). There is currently no private reporting channel. Do not post vulnerability details.

1. Start with a **copy** of [Weekly orders](examples/weekly-orders.ipynb) or a tiny notebook made from invented data. For a reading issue, keep the kernel off. If the problem occurs only with private data, describe the symptom in general terms.
2. Include the viewer version, OS and architecture, Codex desktop version if known, and how you opened the file. Distinguish a queued request, a permission prompt, choosing the viewer and seeing the result. Mention any manual steps.
3. Give the shortest safe sequence, expected result and actual result. For example, open the sample, search for `Saturday` and describe whether the match is highlighted. For a suggestion, describe the task and what gets in the way.
4. Check the title and body before posting. Omit keys, tokens, paths, usernames, private files, outputs, chats and raw logs. Do not attach an original notebook or an unredacted screenshot.

### Prepare a contribution

Use a separate checkout, away from the registered plugin directory. Keep changes focused and include matching English and Chinese text for user-facing changes. Use synthetic fixtures and an isolated home and Codex configuration. Keep the CLI’s temporary directory outside those profiles. Never use a personal notebook as a test fixture.

- **Documentation** — check relative links and headings in both languages. Verify examples and button names against the current viewer. Check offline links in the extracted release before claiming they ship.
- **Code** — follow [development setup](README.md#limits-and-development) and the [CI checks](.github/workflows/check.yml). Add a focused regression test for a fix. Run `npm run check`, `npm run build` and the relevant tests. Include affected generated files. For changes to review or saving, run `node --test tests/review.test.mjs tests/saving.test.mjs` after building.
- **Safety checks** — exercise the failure path too. For example, change the disk version before saving and verify the editor retains the unsaved text and the newer file is untouched. Only enable kernel tests with a trusted interpreter in an isolated test environment.

In the pull request, describe the change, how to reproduce it, the checks you ran and what remains untested. Distinguish a simulated host from a real desktop, and a real Python kernel from a test double. Exclude local profiles, logs, private material and temporary files. Review the [project license](LICENSE) and keep [third-party notices](plugin/dist/THIRD_PARTY_NOTICES.txt) intact.

The build uses the license text in each bundled package when available. For three archives that omit it, the [source list](docs/third-party/sources.json) records the exact versions, archive integrity values, upstream commits and checksums. The [JSON Schema license](docs/third-party/licenses/cfworker-json-schema-4.1.8-MIT.txt) and the [shared text for rehype-katex and remark-math](docs/third-party/licenses/remark-math-MIT.txt) are included for offline review. Recheck the upstream text and lockfile when changing these dependencies.

[Privacy and cleanup](PRIVACY.md#english) · [Using the viewer](README.md)

## 中文

### 反馈普通问题或提出建议

[GitHub Issues](https://github.com/MrLQQ/codex-jupyter-viewer/issues) 仅用于可公开的脱敏反馈。普通问题可先按[问题模板](.github/ISSUE_TEMPLATE/feedback.md)离线整理。怀疑存在漏洞时请先阅读[安全说明](SECURITY.md#中文)。目前没有私密报告渠道，请勿公开漏洞细节。

1. 使用[每周订单](examples/weekly-orders.ipynb)的**副本**，或用虚构数据构造一个最小 Notebook。仅涉及阅读时保持内核关闭。若只有私人数据能触发问题，请概括现象。
2. 写明查看器版本、操作系统与架构、已知的 Codex 桌面版本及打开方式。分别说明请求排队、文件授权、选择查看器和实际显示的情况，注明手动操作。
3. 写出最少的安全复现步骤、期望结果和实际结果。例如，打开示例，查找 `Saturday`，说明匹配内容是否高亮。提建议时请说明希望完成的任务和碰到的困难。
4. 发布前检查标题和正文。去掉密钥、令牌、路径、用户名、私人文件、输出、对话和原始日志。请勿附上原始 Notebook 或未经脱敏的截图。

### 准备贡献

在已注册的插件目录之外使用独立代码副本。改动聚焦当前问题，界面文字同步维护中英文。测试使用合成数据、隔离的用户主目录和 Codex 配置。CLI 的系统临时目录与这些配置目录分开。不要用个人 Notebook 做测试。

- **文档**　核对中英文相对链接和标题锚点，对照实际界面检查示例和按钮名称。说明资料随包提供前，先在解压目录中离线验证。
- **代码**　参考[开发环境](README.zh-CN.md#限制与开发)和 [CI 检查](.github/workflows/check.yml)。修复缺陷时补针对性回归，运行 `npm run check`、`npm run build` 和相关测试，纳入受影响的构建产物。涉及审阅或保存时，构建后运行 `node --test tests/review.test.mjs tests/saving.test.mjs`。
- **安全检查**　也要验证失败路径。例如在保存前更改磁盘版本，确认本地编辑仍在、磁盘新内容未被覆盖。只在隔离环境中使用可信解释器开启内核测试。

拉取请求中写明改动、复现方法、已做检查及未测范围。区分模拟宿主和真实桌面、真实 Python 内核和测试替身。排除本机配置、日志、私人资料和临时文件。请阅读[项目许可](LICENSE)，保留[第三方声明](plugin/dist/THIRD_PARTY_NOTICES.txt)。

构建时优先使用各依赖包内的许可原文。三个归档未附原文，[来源清单](docs/third-party/sources.json)记录了准确版本、归档完整性校验值、上游提交和原文摘要。可离线查看 [JSON Schema 许可](docs/third-party/licenses/cfworker-json-schema-4.1.8-MIT.txt)及 [rehype-katex 和 remark-math 共用的许可原文](docs/third-party/licenses/remark-math-MIT.txt)。变更这些依赖时请重新核对上游原文和锁文件。

[隐私与清理](PRIVACY.md#中文) · [查看器使用说明](README.zh-CN.md)
