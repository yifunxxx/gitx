# QA196：编辑器多选剪贴板

日期：2026-12-01，全程主线程。开始前读取台账，fetch并ff-only整合master及交付分支，无新提交；基线`2de0581432dbb8e5f45b144bbb7e601f429d7e6b`包含master `c2ea1e6012348c09977c68541ed8e190cf43d0ef`（0.1.64）。续办和提交前再次同步。

## 发现和修改

QA193启用Ctrl+D多选后，FileViewer右键菜单仍只读取主选区。复制/剪切漏掉其他片段，粘贴只修改一处；主选区为空光标而次选区有文字时，复制/剪切入口也缺失。

菜单改为检查全部选区。复制/剪切按文档顺序连接所有非空片段，剪切在剪贴板写入成功后一次删除所有片段，保留其他空光标及主选区身份。粘贴按CodeMirror键盘语义处理：行数等于选区数时逐行分配，否则每处插入完整文本。保留换行规范化、BOM和混合换行跟踪、单步撤销、异步操作归属、失败反馈/重试；等待期间修改次选区也会使旧操作失效。中英文文件教程已说明这些规则。

## 自动及浏览器验证

新增16项真实组件/EditorView回归，旧实现14项失败、2项既有失效保护对照通过；修后FileViewer共83项，相关3文件99项通过。覆盖不同主选区、空主光标、LF/CRLF/CR、逐行/重复/空粘贴、写入失败重试、次选区变化、保存和撤销。

happy-dom在focus时同步派发selectionchange，初轮5项因此把多选压为主选区；测试fixture隔离该宿主focus行为，保留初始失败日志。产品焦点逻辑未改；真实Chromium覆盖实际焦点、菜单和撤销。

Chromium共38场：旧新×中英×3种主选区×复制/剪切/粘贴36场，以及修后中英实际Ctrl+D三次、鼠标右键复制、逐行粘贴和撤销2场。全部符合预期，无pageerror；测试浏览器和1496服务已退出。

完整前端243文件3033项通过、4项既有skip；类型/Vite、相关Oxlint、双语Pages及Windows 0.1.64 debug/no-bundle构建通过。Rust源码未改，精确交付CI另行核对。

## Windows原生验证

独立程序`gitx-multiselection.exe`，SHA256 `3330f1399b1b512b92c90250fb6a56c091269be2fd1e0d118f33531c510cfb96`；产品基于2de0581加本项修改，identifier为`app.gitx.qa196native20261201`。使用独立WebView profile、无remote本地fixture和专用settings。

1. `sample.txt`中通过Ctrl+D三次选择三个alpha，右键复制，另一文件右键粘贴并保存；CLI逐字节确认`alpha\nalpha\nalpha`。
2. 从`clipboard-source.txt`复制`X\nY\nZ`，返回sample后重新选择三个alpha并右键粘贴，界面及实际保存内容均为`X one Y two Z three\n`。
3. 一次Ctrl+Z恢复三个alpha；右键剪切移除全部三个片段并保留三个光标，一次Ctrl+Z恢复，保存后与原文件字节一致。
4. 保存期间任务队列显示正在保存，完成后标签无未保存标记。本轮未出现剪贴板权限提示。

AX焦点字段仅报WebView根文档，操作按实际编辑器截图、选中文本、菜单及落盘结果交叉确认；部分动作后第一次AX仍为过渡态，追加只读刷新后取最终状态，未重复执行动作。

自然关闭后7个已记录进程全部退出。fixture的HEAD、全部refs、index、status、config、三个文件及个人settings与基线一致；复制结果先归档后恢复为空，专用settings已归档移除。没有修改用户安装版。本次只覆盖当前Windows中文普通菜单流程；精确异步时序由自动回归验证，其他平台未作原生验收。

## 交付与剩余工作

证据目录：`E:/IDEAproject/gitx/test-results/qa196-multiselection-clipboard-20261201`，保留旧源码、旧版只读加载配置、全部测试/构建日志、browser-results.json、原生AX、target、进程退出、native-saved-results和restored记录。提交/推送完整SHA和精确CI另存delivery记录。

QA195功能2de0581精确CI46557644016全部成功，独立Windows构建成功但未运行GUI，补记其交付结果；echo占位不计E2E。

本阶段新增QA196和QA197，解决QA196。QA197为相邻缓存拆装导致多选可能丢失的待核查事项，单独同步后确认；QA193其余编辑器行为仍待验。原9项加QA193/QA197共11项继续，不将有限菜单验收当作整体目标完成。
