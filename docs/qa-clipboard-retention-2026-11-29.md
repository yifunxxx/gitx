# QA173 剪贴板等待期间的编辑器资源释放

日期：2026-11-29。来源为 QA034 长期资源与跨标签生命周期审阅。开始前读取统一台账，fetch 并 ff-only 整合 master/交付分支；基线 `96040c64101857a39c9d7e95f96464036477acba` 已包含 master `b5987aea07606de7b98d01f7648db8b62f68f4ce`，无新提交。全程主线程。

## 已确认的问题与修复

FileViewer 的复制、剪切、粘贴处理会等待浏览器剪贴板 Promise。关闭或切换编辑器虽然销毁视图并清空界面的等待状态，原异步调用仍捕获 EditorView、操作时 EditorState 和标签对象；请求长期未完成时，连续关闭的多个编辑器会被这些请求继续保留。

新增独立的 `cancellableWait`：编辑器 release 时结束前端等待，使 runClipboard/runMenu 调用链返回。外部请求的处理函数不捕获编辑器作用域；原浏览器操作仍可继续，迟到结果由已经完成的 race 消费。保留现有请求身份、编辑状态及来源检查，旧结果不能修改新文件，也不能清除新请求的等待提示。当前请求失败仍显示原因并可重试，剪切/粘贴仍可撤销。

此处取消的是前端等待，不是浏览器权限或系统剪贴板操作。已经发起的复制仍可能晚些写入剪贴板，本轮未改变这项外部行为。

## 复现与归因修正

证据目录：`E:/IDEAproject/gitx/test-results/qa173-clipboard-retention-20261129`。

初稿只检查单个关闭编辑器，旧实现三项失败，首次修复后仍失败。堆快照显示 happy-dom 中 CodeMirror 模块级 scratchRange 保留最后一次测量所使用的 DOM 和编辑器；因此单对象是否回收不足以证明请求导致的累积。台账已记录纠正，不将初稿结论作为最终证据。

最终对照对 copy/cut/paste 分别执行：先完成并关闭一个正常对照，再连续启动三个未完成请求、逐个关闭编辑器，跨事件循环显式 GC，并以 WeakRef 检查视图、操作时状态和标签。

| 对照 | 正常完成后关闭 | 三个未完成请求对应的关闭编辑器 |
| --- | --- | --- |
| 基线实现，三种操作 | 三类对象均释放 | 每种操作的三个视图、状态和标签全部保留 |
| 修复后，三种操作 | 三类对象均释放 | 每种操作的前两个全部释放，仅最后一个继续由 scratchRange 保留 |

最终旧三项失败、修后三项通过，见 `retention-before.log` / `retention-after.log`。旧最终快照有三个 EditorView，三条非 weak 根路径均经过 held clipboard Promise → PromiseReaction → Generator → parameters_and_registers → EditorView。修后最终快照只有一个，其根路径经过 CodeMirror 模块 Context → scratchRange → Range → Text DOM → cmTile → EditorView，见 `before-final.paths.json` / `after-final.paths.json` 及相应堆快照。路径解析使用快照自身 meta，不依赖固定字段偏移。

这证明受控宿主中的请求保留链被解除，不是原生自然 GC 时机、保留字节数或全应用无泄漏的结论。scratchRange 现象仅在 happy-dom 中确认，没有修改 CodeMirror 依赖。GC 探针与旧 Vue 副本归档到证据目录，不纳入默认测试。

诊断初稿另有两项宿主问题：CLI execArgv 字符串被拆分，worker 未正常启动；mergeConfig 合并 include 数组，意外扩大单 worker 的测试范围并产生交叉 mock 失败。两次均停止并修正配置，最终使用明确文件过滤；不作为正式全量回归结果或产品缺陷。构建命令首次 here-string 格式错误在启动构建前已纠正。

## 自动与浏览器验证

- 新增 12 项 FileViewer 回归覆盖三动作 × 切换/关闭/卸载/loading。检查真实菜单处理 Promise 在原剪贴板未完成时已返回，并确认迟到拒绝不修改文档、不产生旧错误。基线 12 项全部失败，修后 FileViewer 67 项加等待工具 5 项共 72 项通过。
- 等待工具覆盖成功、当前失败、取消先于成功/失败、迟到完成及完成后取消。完整前端 229 文件、2763 项通过，4 项既有跳过，85.66 秒；类型检查、Vite 生产构建及相关 oxlint/oxfmt 通过。既有 chunk 和动态/静态导入提示保留。
- 实际浏览器挂载当前 FileViewer、fileViewerStore、CodeMirror、菜单、翻译及样式，工作区/文件后端和 Clipboard API 使用受控宿主，没有读写系统剪贴板或更改权限。
- 中文深色 11 份记录：复制等待后切文件，新粘贴等待期间拒绝旧复制，新粘贴成功及 Ctrl+Z；剪切期间关闭后迟到成功；粘贴期间卸载/恢复后迟到拒绝；当前粘贴失败、重试成功。英文浅色 6 份记录：剪切期间切换工作区，新粘贴等待时旧剪切成功不影响它；当前失败、重试及撤销。全部操作通过实际菜单/按钮/键盘完成，记录正文、dirty、pending、状态、错误与编辑器数量。
- 两场无 page error/unhandled rejection，读取的 console error/warn 均为空，中文/英文截图已在本轮工具记录检查；状态证据为 `browser-zh-CN.json` / `browser-en.json`。测试标签关闭，1468 服务退出。

## 构建、现场与范围

Windows 独立 debug/no-bundle 构建通过，Rust 编译 2 分 36 秒，见 `native-build.log`。归档 `gitx-qa173.exe` SHA256 为 `F3E27BE5CF609EEC207658A37E6303CE8A9861C8AB65E31E93A677AEA39AAC6B`。新 identifier 为 `app.gitx.qa173clipboard20261129`；本项不启动原生实例，未验证原生 WebView 精确权限等待/资源回收，未更新用户安装版。没有 Rust 产品修改，不额外重复本机完整 Rust 工作区。

旧 QA007/046 原生现场的 11 个 PID/创建时间/路径身份仍一致；本项没有操作该窗口或权限提示。旧 fixture 的 HEAD/index/status/正文及个人 settings 按既有基线核验；旧 Vue 副本与基线逐字节一致，GC/堆路径/17 份浏览器记录、506 处报告链接与产物哈希核对通过，结果归档到 `verification.json`。Pages 检查通过：中英各 22 页、79 命令、33 设置及 318 本地链接。本轮已停止的实验及浏览器服务不留后台任务。

本轮新增并解决 QA173 一项，原 QA064、046、034、023、032、007、008、009、010 及七项目标继续。QA154 的等待/错误反馈仍有效，本报告补足其资源释放边界。提交前再次 fetch 并 ff-only 整合两分支无新提交；提交、推送和 CI 状态随后补记，以实际返回与远端完整 SHA 为准。

## 交付补记

功能提交 `4dfc2fb1740aba838e6bac85d35847a2bb4fc3c1` 首次推送成功，独立 ls-remote 完整 SHA 一致，无凭据提示。精确提交的 CI run `46200439956` 全部成功，包含前端测试/类型/Vite/bindings、原工作区 Rust 回归、Linux 应用 lib 73 项、fmt/Clippy 与编译；echo 占位任务不计作 E2E。日志与运行元数据归档到 `ci-full.log` / `ci.json`。补记前再次同步 master 与交付分支，无新提交。
