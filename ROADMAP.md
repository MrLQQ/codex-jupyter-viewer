# Roadmap · 开发路线

## 0.4 · Portability / 跨平台

- Keep the macOS launcher. Test a local marketplace pinned to Node.js with spaces and Unicode paths.
- Verify environment discovery, kernel shutdown and preview without Python. Test on native Windows and Intel Mac desktops before claiming full support.
- 保留 macOS 原有启动方式。验证跨平台本地安装、中文路径、环境发现、内核回收与无 Python 预览。Windows 和 Intel Mac 桌面体验仍需实机验证。

## 0.5 · Editing / 编辑体验

- Localize the UI in English and Chinese, including runtime warnings and accessible labels. Test Jupyter keyboard commands in both edit and command modes.
- Prototype opt-in draft recovery with conflict checks. Keep manual saves as the default. Profile notebooks with many images before changing rendering.
- 为工具栏、运行提示和辅助功能补齐中英文。区分命令与编辑模式的快捷键。先验证草稿恢复及外部冲突，再考虑可选自动保存。用图文长文档测量性能。

## 1.0 · Distribution / 稳定发布

- Verify install, upgrade and removal on each supported desktop. Publish versioned packages with checksums and a compatibility table. Record a short walkthrough using only the public examples.
- 逐平台验证安装、升级和卸载，提供带校验值的版本包和兼容表。使用公开示例录制简短操作演示。
