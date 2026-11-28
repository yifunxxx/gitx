# QA174 终端剪贴板等待与会话释放

日期：2026-11-29。接续 QA173 的相邻资源路径审阅。开始前读取台账，fetch 并 ff-only 整合 master/交付分支成功，干净基线 `5aabd2b311b3be3e94a096ae5667cb9fc9d43cff` 已包含 master `b5987aea07606de7b98d01f7648db8b62f68f4ce`，无新提交。全程主线程。

## 问题与实现

TerminalView 的 copy/paste 直接 await 外部 Clipboard Promise；关闭/卸载或粘贴上下文失效仅拦截迟到结果，原调用链仍捕获 Session、终端、连接、DOM 与组件作用域。多个长期未完成请求可以继续保留已关闭会话。

复用 QA173 的独立 `cancellableWait`，为每会话当前剪贴板操作保存取消句柄，在关闭开始、移除或更新剪贴板操作时结束旧前端等待。粘贴的切换/隐藏/导航/退出/输入等原有失效入口同时结束等待；旧 finally 按句柄身份清理，不能清除新操作句柄。复制在单纯切换标签后仍可向原会话报告错误，保持原有行为；关闭/替换后不再回填旧错误。

此处不取消浏览器权限或系统读写，不更改 TerminalConnection/ConPTY 的关闭实现。已经发出的旧复制仍可能晚些写入系统剪贴板。新的句柄只结束不再需要的前端处理，不代表外部操作结束。

## 自动与资源证据

证据目录：`E:/IDEAproject/gitx/test-results/qa174-terminal-clipboard-20261129`。

- 新增首 17 项真实组件回归：复制覆盖关闭、慢关闭、卸载及被新复制/粘贴替代；粘贴另覆盖切换、隐藏、导航、同路径重开、进程退出、键盘输入、composition 和原生 paste 事件。基线全部失败，修后相关 98 项通过。末次审阅新增 3 项旧 finally 与新取消句柄交错的回归，最终 TerminalView 96 项加共享工具 5 项，共 101 项通过。
- 诊断使用真实 TerminalView、模拟终端/连接，避免 mock 全局数组保留对象。copy/paste 各有一个已完成对照及连续三个未完成请求；卸载后跨事件循环显式 GC。旧正常对照四类对象均释放，三个等待请求的 Session/终端/连接/DOM 全部保留；修后两个场景的全部对象释放。见 `retention-before.log`（2 失败）及 `retention-after.log`（2 通过）。
- 最终旧快照含 3 个 QaTerminal，非 weak 根路径均经过 held clipboard Promise → PromiseReaction → Generator → parameters_and_registers → Session proxy → terminal；修后快照 QaTerminal 数为 0，见 `before.paths.json` / `after.paths.json`。这确认组件请求保留链，不能推算真实 xterm 或原生 WebView 的内存量、GC 时机及全应用泄漏状态。探针和配置已移出默认测试范围，归档证据目录。
- 产品最终代码的完整前端 229 文件、2780 项通过，4 项既有跳过，79.92 秒。随后仅补 3 项测试，最终相关 101 项和类型检查通过；不把 2780 项写作包含这 3 项。Vite 生产构建与相关 oxlint/oxfmt 通过，既有 chunk 提示保留。

## 真实 xterm 浏览器复查

实际浏览器挂载当前 TerminalView、真实 xterm/FitAddon、菜单、翻译及样式，工作区、TerminalConnection 和 Clipboard API 受控。没有读写系统剪贴板、没有真实 shell 命令；模拟连接记录输入并回显，从界面可核对 `pasted` 到达。

中文深色 11 份正式记录确认正常粘贴、复制后台错误只标记原标签且切回可见、再次复制期间关闭、旧复制拒绝不清新粘贴等待、隐藏恢复后旧成功不发送输入、当前失败与重试，以及卸载后旧拒绝不回填。英文浅色 7 份记录确认导航后旧粘贴失效、后一次复制取代前一次、关闭后新会话保持等待、失败/重试和最终卸载。两场新旧操作均来自实际按钮/菜单，全部连接关闭、DOM 终端为零、没有 pending 或错误。两个页面的 error/unhandledrejection 为空，console error/warn 为空。18 份记录见 `browser-zh-CN.json` / `browser-en.json`；英文正常回显截图已在工具记录检查。

初版宿主通过模板 ref 读取未 expose 的组件状态，得到空 sessions；已改为 DOM 与模拟连接记录。另因诊断按钮改变焦点，部分旧场景没有有效粘贴，初稿保留为 `browser-initial-host.json` / `browser-focus-control.json` / `browser-focus-second.json`，不计通过。宿主改为显式恢复活动终端 textarea 焦点后 settle，并重启服务器；正式运行使用只增加观测的临时源码 transform 记录取消代次/焦点，不改产品条件。恢复后实际回显和连接输入均已确认；没有把初稿无输入归因产品。测试标签及 1468 服务已关闭。

## 构建、现场与交付范围

Windows 独立 debug/no-bundle 构建通过，Rust 编译 2 分 31 秒；产物 `gitx-qa174.exe` SHA256 `5D83571F3BF4B31F548E52DA57F0BBA4227B838F4FA70EF0C11DEFF86170AECC`，identifier `app.gitx.qa174terminal20261129`。本项未启动原生实例，未验证真实系统剪贴板权限等待的内存回收；安装版未更新。没有 Rust 产品修改，不重复本机完整 Rust 工作区。

旧 QA007/046 原生现场 11 个 PID/创建时间/路径身份保持，本项未操作权限提示；旧 fixture 的 HEAD/index/status/正文及个人 settings 按基线核对。源码旧副本、GC/堆路径、18 份浏览器记录、509 处报告链接及产物哈希核验通过，见 `verification.json`。Pages 中英各 22 页、79 命令、33 设置及 318 本地链接检查通过。临时 Python 字符串转义失败只影响堆路径脚本生成，改用原生文件读写后成功；验证器首次默认 GBK 无法读 UTF-8 日志，显式 `-X utf8` 后完成，均非产品故障。

本轮新增并解决 QA174，原9项及七项目标继续；QA066 的旧粘贴归属与等待反馈证据由本报告补充资源边界。提交前再次 fetch 并 ff-only 整合两分支，无新提交；独立提交推送及精确 CI 结果随后补记。

## 最终交付

功能 `25c2fc5d518a6d8d1f8ecb90bc5d603f1d043453` 首次推送成功，ls-remote 完整 SHA 一致，无凭据提示。精确提交 CI run `46202596415` 全部成功：最终前端 2783 项通过/4 既有跳过，包含最后新增的 3 项；Linux 应用 lib 73 项及原工作区 Rust 回归、fmt/Clippy、类型/Vite/bindings/编译通过。echo 占位不计 E2E。第一次 watch 因 GitHub API EOF 中断，重新读取同一 run 确认仍在执行，随后继续等待成功；没有重跑 CI 或把查询失败当作测试失败。补记前再次同步两分支，无新提交。
