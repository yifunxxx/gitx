# QA213 文档格式化

日期：2026-12-01。来源：用户请求 JSON 文件右键格式化与其他代码缩进。

## 修改与行为

基线包含 master `b2208e7`、原交付 `11fa3a3` 与 QA212 `b296b36`；提交前 fetch 与三个远端引用整合检查无新提交。用户要求仅主线程后，控制层接入、修正、最终自动/浏览器验收及提交均由主线程完成。

- 文件编辑器右键「格式化文档」，默认 Ctrl+Alt+L / macOS Cmd+Option+L；复用快捷键设置、查找动作、正文焦点和只读保护。
- 严格 JSON 先验证语法，再仅重排原始 token 之间的空白，保留大整数、指数原文、负零、重复键及字符串转义。纯文本内有效 JSON 对象/数组也支持。
- JSONC、JS/TS、CSS/SCSS/LESS、HTML/Vue、Markdown/MDX、YAML 按需加载 Prettier。其他具备语法支持的语言使用 CodeMirror 全文缩进，未知纯文本提示无规则。
- 格式化在独立 module worker 中计算，完成/失败/取消立即终止；显示进行中、取消、错误和不支持反馈。重复请求不重复启动；编辑、选区、路径、恢复锁、切标签与销毁会取消旧结果。
- 一次可撤销事务，不自动保存；保留 BOM、首种换行及末尾换行有无。整篇排版规范化混合换行，但撤销精确恢复原分隔符。缩进回退避免把 BOM 当作空格删除。
- Vite worker 使用 ES module 输出，确保按需加载的格式化插件可在生产包中分块加载。

## 验证与证据

- 新增32项格式化核心、22项控制层、2项界面/快捷键测试；定向3文件89项通过。
- 最终完整前端257文件3317项通过，4个既有跳过；无未处理异步错误。类型、Vite生产构建、相关Oxlint/格式检查和双语文档检查通过。
- 真实 Chrome 中英文×深浅主题28条状态记录通过：右键 JSON 文本排版、大整数/重复键/转义保持、实际 worker 运行、Ctrl+S 捕获内容、一次撤销、错误不改原文、Ctrl+Alt+L 格式化 JS、只读菜单禁用。无 pageerror 或 console warning/error，截图人工检查。
- 生产构建生成的真实 worker 通过独立 HTTP 页面加载，8场覆盖 JSON、TS、Vue嵌入脚本、CSS、YAML、Markdown、语法错误及不支持语言的回退信号；包含动态插件真实加载，不只检查打包命令退出。
- 证据：`test-results/editor-format-related.log`、`editor-fold-format-full-tests-final.log`、`editor-format-build-final.log`；`test-results/qa211-editor-fold-format-20261201/browser-format-results.json`、`production-worker-results.json` 及截图。服务和浏览器均在 finally 关闭。

## 诊断与限制

首轮完整测试3315项断言通过，但旧样式fixture缺必填path产生39条异步异常；补齐两个测试标签的path后完整重跑通过，不算产品缺陷。首轮生产打包发现默认IIFE不支持worker动态分块，改为ES module后构建及实际加载通过。开发浏览器首次加载Prettier时Vite动态依赖优化重载了测试页；关闭测试宿主自动发现后四场完成，产品生产worker单独验证通过。

两空格与格式化规则为内置规则，本轮未读取项目 Prettier 配置或提供语言服务器。语法缩进不会推断无效代码的作者意图。大型文件的worker计算可取消，传入/返回整篇文档和应用编辑仍需要内存；本轮没有宣称大文件性能目标全部通过。

Windows 原生 WebView 与其他平台 GUI 未在本轮重验，用户安装版未更新。代码、自动测试、浏览器验证及生产worker验证分别如上。本项独立提交 `8122cd0049a164690e4b6cea1ee15794913545d4` 已推送并核对远端完整SHA一致；精确 CI `46610044528` 前端与 Rust 全部成功，E2E占位不计测试。原10项长期QA保持。
