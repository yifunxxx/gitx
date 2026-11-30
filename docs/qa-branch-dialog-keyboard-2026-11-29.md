# QA183 分支命名弹窗键盘保护

日期：2026-11-29。工作区为独立 `checkout-target-safety/gitx`，全程主线程。开始前读取统一台账，fetch 并整合 master/交付分支成功；基线 `d17b1531e014b1413f38b5c9fc1ff039afb4efc3` 包含 master `0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`，没有遗漏远端提交。

## 发现与修改

续查分支菜单时，QA077 的跨仓库来源保护已存在且相关回归仍通过。相邻的新建、重命名分支窗口直接把名称输入框的 Enter 交给提交函数，未区分输入法候选确认、keyCode 229 兼容事件、按住键重复和已经消费的事件。新建窗口还直接处理 Escape，绕过 DialogHost 已有的保护。

真实 DialogHost 和两个实际组件新增22项：修改前14失败、8对照通过。其中8项 Enter 会错误返回新建/改名结果，4项新建 Escape 关闭草稿，另外2项普通 Enter 没有消费事件。调用者收到有效结果后会继续执行分支操作，因此问题不只是视觉焦点。

两个输入框的 Enter 处理现在先过滤上述四类事件，有效 Enter 消费事件后才提交。新建窗口取消自身未经保护的 Escape 监听，和重命名窗口一样由 DialogHost 统一处理。名称校验、复选项、普通 Enter、提交按钮、取消按钮和上层弹窗保留原有行为。

## 验证

- 新增22项全部通过；与分支操作生命周期、引用目标及DialogHost合并运行共110项通过。
- 完整前端235文件，2914项通过、4项既有skip，退出0。类型检查和Vite生产构建通过。
- 相关oxlint退出0；保留新建窗口原有正则的 `no-useless-escape` 警告，本次未改该校验表达式；没有新增lint错误。
- Chromium `158.0.8127.37` 使用真实Vue组件、DialogHost及生产CSS完成36条前后/对照记录，pageerror为0。16条真实浏览器按键记录覆盖浅深两主题、两种窗口、Enter/Escape：第一下关闭子窗口，恢复焦点后第二下为 `repeat=true/isTrusted=true`；旧版会误提交或关闭，修后草稿保持，再释放并重新按键才按正常操作完成。重命名窗口原有Escape保护作为对照保留。
- 16条浏览器合成输入法边界覆盖isComposing及229、Enter/Escape；4条正常Enter和按钮取消对照通过。**合成事件的isTrusted=false，不冒充Windows系统IME或实体键盘验收。** 截图检查浅色新建窗口的草稿与按钮保持；没有改变样式或窗口布局。

证据目录：`E:/IDEAproject/gitx/test-results/qa183-branch-dialog-keyboard-20261129`。包括 `before.log`、`targeted.log`、`frontend.log`、`build.log`、`browser-check.mjs`、`browser-results.json`、新旧源码及两主题截图；浏览器/server已退出，1483端口无监听。

## 交付与边界

本项没有操作实际Git仓库，没有改Rust/后端协议。前一组QA182原生分支操作使用当时已交付产品，不能作为本项新键盘保护的原生结果；本轮不额外打包或替换用户安装版，系统IME与物理长按留在QA009范围。旧终端权限现场保持，不处理其权限提示。

提交前再次同步两分支并核对文档及当前差异后独立提交推送，完整SHA与精确CI另记。新增并解决QA183一项，回到原9项持续事项，总体七项目标继续；数量不代表全部潜在问题或完成比例。

功能提交 `fd4d4bcb2ea360e507ac7782886884b96b16f073` 首次推送成功，独立ls-remote完整SHA一致。精确CI `46226899411` 全部成功，前端测试/类型/Vite/bindings及Rust工作区/应用lib测试、fmt/Clippy/编译通过，echo占位不算真实E2E；完整结果存于 `ci-final.json`。补记前再次fetch并整合两分支无新提交，550处报告本地链接与证据哈希核对通过。旧终端11身份和个人settings哈希保持，见 `identity-verification.json`。

2026-11-29后续有限原生补证：在[QA184分支窗口复查](qa-branch-dialog-ui-2026-11-29.md)的独立0.1.61程序中，新建窗口通过Windows系统IME的候选Enter确认、Escape取消，两次都保留窗口，没有误创建；随后按钮创建成功。原生按键由工具发送，没有事件字段录制，不能扩大为实体键盘、长按或其他输入法验收。重命名仅观察到独立组合浮窗，取消后保持窗口，未完成相同候选确认流程。上述新建范围已有后续证据，不再列为完全未测；其余边界继续归QA009。证据位于QA184目录的`native-create-ime-*`截图/可访问树及Git核对记录。
