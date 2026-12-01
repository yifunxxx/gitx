# QA198：右键选中文字时保留全部选区

日期：2026-12-01，全程主线程。开始及续办前读取台账，fetch并ff-only整合master与交付分支成功；基线`e0fc0b6634da5bb4cf9261ea468c789c1f56c219`包含master `c2ea1e6012348c09977c68541ed8e190cf43d0ef`（0.1.64），无新增远端提交。

## 原生归因

QA197原生验收发现，Ctrl+D选中三处alpha，切到工作区再返回文件后，直接右键正文的第三个alpha，菜单不含复制/剪切。重新选择并从行号区操作则可以剪切三处。浏览器未复现，故先登记为独立待核查项，没有将此场计为QA197原生通过。

本项复用已核SHA的QA197产品程序，在另一个无remote测试仓库及独立WebView profile记录真实事件。CDP仅观察DOM、CodeMirror状态和事件；所有界面输入由Windows Computer Use执行。返回标签后的三个选区仍是`[0,5] [10,15] [20,25]`，主选区为第三处。可信右键pointerdown/mousedown后，WebView重新聚焦编辑器并把选区改为位置22的单空光标，然后才触发mouseup/contextmenu。没有附加左键事件；本场排除了缓存丢失和工具先左击的解释。

## 修改

在FileViewer的mousedown处理右键：只有事件来自正文、坐标命中既有非空选区时，阻止浏览器默认重定位并同步编辑器焦点。菜单仍由原来的contextmenu流程打开。选区外、空光标、中键和行号不被新增逻辑拦截；普通左键仍定位。没有新增全局监听、定时器或缓存。

双语文件教程补充切回文件后直接右键选中文字的行为。没有新增快捷键。

## 自动与浏览器验证

真实FileViewer新增9项：三个主选区的多选、反向单选，以及中键/选区外/空光标/无法映射坐标/行号五项对照。旧实现4失败、5正常对照通过；修后FileViewer与FileEditorTabs相关124项通过。最初3项菜单断言误在组件内部查询Teleport菜单，改为查询实际页面菜单后通过，原始失败日志保留。happy-dom的focus宿主隔离沿用QA196测试夹具，真实focus另由浏览器和原生验证。

Chromium真实EditorTabs/FileViewer/store，旧新×中英×五场共20条记录：未聚焦多选、已聚焦多选、未聚焦单选、选区外右键和普通左键。选中文字时全部选区保持，菜单复制/剪切可用，实际剪切及一次撤销通过；新实现只在选中文字处取消默认mousedown。旧Chromium也保持选择，所以不能把此浏览器对照说成复现了WebView缺陷。初次事件记录在capture监听的microtask读取defaultPrevented过早，改为事件完成后的计时任务观察，不改变产品事件；失败记录保留。无pageerror，深浅主题宽窄窗口截图已留，浏览器及1498服务退出。

完整前端243文件3057项通过、4项既有skip；类型/Vite、相关Oxlint、双语Pages和Windows debug/no-bundle构建通过。

## 修后Windows原生验证

独立程序SHA256为`69574c33024919a69d202729c39c0019429bb6dc627b3b68ea38f18d98517c67`，identifier为`app.gitx.qa198native20261201`。使用同一无remote仓库及新的profile，前后使用相同位置右键。

Ctrl+D三次、切工作区返回后直接右键第三个alpha：事件记录确认mousedown已取消默认定位，三处选区仍保持，复制/剪切菜单正常。点击剪切后正文为` one  two  three\n`，一次Ctrl+Z恢复原文和三处选区，未保存标记消失。再切工作区返回，在未选中的one上右键，mousedown没有被拦，按原有行为定位为位置7的空光标。双击第一个alpha形成单选区，往返工作区后直接右键，也保留该选区并显示复制/剪切。Escape关闭菜单后焦点回编辑器。

所有输入来自真实Windows鼠标/键盘路径；观察脚本仅记录，不调用编辑器命令或修改状态。旧新两阶段各7个记录进程均自然退出，调试端口不再监听；HEAD/refs/index/status/config、两个文件及个人settings均与基线一致。两份专用settings分别归档后移除。

## 证据与交付

证据目录：`E:/IDEAproject/gitx/test-results/qa198-native-context-focus-20261201`。包括旧源码、before-final/targeted-final/frontend/build/lint/docs/native-build日志、旧原生事件链、after下修后原生记录、browser-results、restored及原始测试失败记录。

提交前再次fetch、ff-only整合两分支无新提交。QA197精确提交e0fc0b6的CI46565224002已核对全部成功，echo占位不计E2E。本项独立提交推送及精确CI结果记录在delivery文件；未更新用户安装版，其他平台未做原生复查。

本轮完成QA198归因与修复，没有新增其他缺陷；原9项加QA193其余验收共10项继续。已知事项数量不是项目所有潜在问题的总量，整体目标仍在进行。
