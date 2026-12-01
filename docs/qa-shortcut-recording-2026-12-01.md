# QA215 快捷键录制输入反馈

日期：2026-12-01。主线程执行，用户安装版未更新。

## 结论与范围

原生 `Ctrl+Alt+L` 无反应的观察没有证明格式化动作有缺陷：独立 Chrome 页面两次都只收到 L 的 keyup，没有 keydown；`Ctrl+Alt+K` 收到完整事件。GitX 设置改绑 K 后，原生格式化与一次撤销成功。具体的系统快捷键、输入钩子或注入来源没有确定；不宣称解决了外部事件拦截，也没有改默认绑定或在 keyup 执行动作。

本项完成录制器反馈改进：收到缺少按下事件的修饰组合松开事件时，提示未收到完整组合，并允许直接重试。草稿只在完整合法的 keydown 后修改。录制期间提供等待说明，中英文设置教程补充改绑、保存、菜单替代入口及检测限制。

开始、续办和提交前均 fetch 并 ff-only 整合 `origin/master` 与交付分支成功，最终基线为 `3781742ccf34b3a932f8cadb4139cc888d297677`，包含 master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`（0.1.66）；没有遗漏远端新提交。

## 实现

- 只在当前录制输入框内跟踪收到的 keydown；按物理 code 匹配，原生 code 为空时按不区分大小写的 key 匹配。
- 被拒绝的 repeat、IME 等 keydown 也进入跟踪，避免松开时误报。保留冲突、系统保留键、AltGraph、Escape、Tab 和禁用行为。
- 最多跟踪 64 个键；记录不完整时停止推断缺失事件。开始/停止/失焦/筛选/禁用清空状态，无定时器、全局监听或 DOM 持有。
- keyup 仅显示反馈，绝不录入或执行。仅在 Ctrl/Alt/Meta 仍按住且组合符合既有输入规则时判断；完整组合被吞掉、修饰键先松开等情形无法据此检测，等待说明与教程明确提供重试方法。

## 验证

| 层次 | 结果 |
| --- | --- |
| 新增回归 | 21 项；首批18项在旧版7失败/11正常对照，最终 KeymapPanel 33项通过 |
| 完整前端 | 258文件，3363通过，4项既有skip，无异步错误 |
| 编译/静态 | vue-tsc、Vite、定向Oxlint、diff检查通过；既有大块提示保留 |
| 双语Pages | 22中文+22英文页面、91命令、33设置、366链接与构建通过 |
| 真实Chromium | 中英×深浅四场24条记录，缺失事件、重试、冲突、Esc、完整原组合、Tab通过；无页面异常 |
| 原生Windows | 完整新构建，真实录制Ctrl+Alt+L显示缺失提示；直接K重试成功、保存后JSON格式化38字符/1行→84字符/10行，Ctrl+Z恢复原文及干净状态 |

浏览器初轮发现录制结束焦点落到body，旧版四场对照同样复现，单独登记 **QA216**；本项不声称焦点恢复通过。另一次脚本错误把编辑器动作与允许共享键的Git.Push当作冲突，已改用与编辑器上下文重叠的Settings组合，最终24条通过；未据此修改产品冲突规则。

## 原生证据与现场恢复

本地证据：`E:/IDEAproject/gitx/test-results/qa215-native-format-shortcut-20261201`。

- `native-input-records.json`：独立页面L/K/L的16条可信事件，L无keydown，AltGraph/composing为false。
- `after/`：改动前同源码应用的录制及K格式化/撤销对照，7个GitX身份自然退出。
- `chrome-exit.json`：独立Chrome 8个记录身份退出，9488监听消失。
- `final/missing-keydown.json`、`retry-bound.json`、`rebound-format.json`、`rebound-undo.json`：最终原生状态。
- `final/process-exit.json`、`restored.json`：最终7个记录身份退出、9487监听消失，fixture文件/HEAD/refs/index/config和个人settings与基线一致，专用settings归档移除。
- 新程序SHA256：`4e6999ce1b1d12f80ab3c80c339c786dd7ed1ed6d20a0be393687e885629cc3e`。隔离identifier/profile、无remote测试仓库；CDP只读观察，输入使用Computer Use。
- `full-tests.log`、`build.log`、`docs-build.log`、`native-build.log`、`browser-results.json`、`focus-before.json`保留完整验证与失败边界。

QA215应用分发核对及反馈改进完成；外部输入来源未归因。功能`b2d3c231b4cb8bdb058a2a571f74e704bc3189ba`独立推送且远端完整SHA一致，精确CI46624129046前端/Rust全部成功，E2E echo占位不计测试。

后续[QA216](qa-keymap-focus-2026-12-01.md)已修复本报告发现的录制焦点问题，并补原生Enter重录/Esc/Tab连续操作。QA193与原9项长期验收共10项继续，不代表全部潜在问题。
