# QA216 快捷键录制后的焦点恢复

日期：2026-12-01。主线程执行，用户安装版未更新。

## 问题与修复

QA215复验发现成功录制快捷键后焦点落到body，无法直接用键盘继续操作。旧版真实Chromium中英×深浅四场均复现；原生旧构建的`retry-bound.json`同样记录active为body，不能以happy-dom中原有焦点断言通过代替真实浏览器行为。

录制完成或Esc取消时，组件先结束录制，再等待Vue更新后聚焦原“重新绑定”按钮。Chromium移除仍聚焦的录制input时同步发出blur，旧处理无条件再次结束录制，递增版本号，使首次安排的焦点恢复失效。旧input还可能中断另一个动作刚开始的录制。

修复只让仍属于当前录制动作的input响应blur。由结束录制/切换动作引发的旧节点销毁不会再取消新状态。主动离开、Tab、筛选、禁用、卸载仍保留既有取消行为，不新增监听器或定时器。

开始前读取台账，fetch并ff-only整合master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`及交付`b2d3c231b4cb8bdb058a2a571f74e704bc3189ba`成功，无新提交。QA215的精确CI46624129046前端/Rust成功，E2E echo占位不计测试。

## 自动与浏览器验证

| 验证 | 结果 |
| --- | --- |
| 新增回归 | 7项，旧版3失败/4对照；补模拟DOM移除时blur，覆盖成功/Esc/切换及主动退出 |
| 相关回归 | KeymapPanel、SettingsDialog与keymap共86项通过；最终测试类型标注后Panel40项复跑通过 |
| 完整前端 | 258文件，3370通过，4项既有skip |
| 类型/构建/静态 | vue-tsc、Vite、定向Oxlint与diff检查通过；既有大块提示保留 |
| 浏览器旧新对照 | 中英×深浅×成功/Esc，旧8条焦点恢复均false，新8条均true；捕获事件确认旧序列以input blur结束，新序列随后有原按钮focus |
| 浏览器组合 | 24条缺失输入/重试/冲突/Esc/完整原组合/Tab通过；重试与Esc的按钮焦点断言通过，无页面异常 |

首次类型检查发现新增测试helper的泛型Node与Element比较被TypeScript拒绝；仅将比较显式提升为Node，最终类型/构建和40项回归通过。保留初次失败日志，不计产品故障。

本项没有增加动作或设置，沿用QA215已构建的双语教程；不把旧Pages构建写为本项重跑。

## 原生与交付

Windows最终新构建通过。原生录制Ctrl+Alt+K后只读状态确认焦点在原“重新绑定”按钮；无需鼠标，Enter直接再次录制，Esc取消后仍回该按钮，Tab继续到“移除绑定”。取消设置草稿后正常退出。

证据目录：`E:/IDEAproject/gitx/test-results/qa216-keymap-focus-20261201`。

- `focus-before.json`、`focus-after.json`：旧新各8条完整焦点与事件序列；`browser-results.json`：24条组合。
- `tests-before.log`、`tests-after.log`、`typed-tests-final.log`、`full-tests.log`及最终构建日志：自动结果与首次类型失败保留。
- `final/record-focus.json`、`escape-focus.json`、`next-button-focus.json`：原生active分别为重新绑定、重新绑定、移除绑定。
- 程序SHA256：`c2b56b01e6c2ac71586c8213f185217900bdad240710d1859439ed3f07430d43`；隔离identifier/profile、无remote fixture，CDP只读，输入使用Computer Use。
- `final/process-exit.json`、`restored.json`：7个PID/创建时间身份自然退出，9487监听消失；文件/HEAD/refs/index/config和个人settings与基线一致，专用settings归档移除。

提交前和交付补记前均再次fetch并ff-only整合两分支成功，无新提交。QA216功能`01bab7504fbe2b5d2fd502936dcdf5099fac200d`独立推送且远端完整SHA一致，精确CI46626502771前端/Rust全部成功；E2E echo占位不计测试。用户安装版未替换。

原七项目标及其他已知待办继续，不用测试数量代表总体完成度。
