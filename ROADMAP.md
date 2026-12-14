# Roadmap · 开发路线

## 0.4 · Portability / 跨平台

- Keep the macOS launcher. Test a local marketplace pinned to Node.js with spaces and Unicode paths.
- Verify environment discovery, kernel shutdown and preview without Python. Test on native Windows and Intel Mac desktops before claiming full support.
- 保留 macOS 原有启动方式。验证跨平台本地安装、中文路径、环境发现、内核回收与无 Python 预览。Windows 和 Intel Mac 桌面体验仍需实机验证。

## 0.5 · Editing / 编辑体验

- **Beta 1** · English and Chinese UI, keyboard navigation and cell commands. / 中英文界面、键盘导航与单元格操作。
- **Beta 2** · Optional local drafts and autosave, conflict detection and long-notebook profiling. Manual saves remain the default. / 可选本机草稿与自动保存、外部冲突检测、长文档性能测试，默认手动保存。
- **Desktop verification** · Check that host path access, save permissions, draft recovery after reopening, shortcuts and theme changes work in the desktop panel. / 发布稳定版前在桌面端复核宿主路径与保存权限、关闭重开后的草稿恢复、快捷键和主题切换。

## 1.0 · Distribution / 稳定发布

- Verify install, upgrade and removal on each supported desktop. Publish versioned packages with checksums and a compatibility table. Record a short walkthrough using only the public examples.
- 逐平台验证安装、升级和卸载，提供带校验值的版本包和兼容表。使用公开示例录制简短操作演示。
