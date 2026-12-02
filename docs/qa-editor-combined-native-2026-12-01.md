# QA193：编辑器操作与大文件原生组合补验

2026-12-01，全程主线程。开始前再次fetch并整合master/交付分支，无新提交，基线46e51149d379bc3be571ffddf59551f5a1f64b10包含master c2ea1e6。复用QA206同源码Windows程序，SHA256 c2b69714be457df7f56940d22c21315b12a7082fa8d904650a757a044c7a7dc6；独立profile、settings、无remote仓库。用户安装版未更新。

## 已完成的原生操作

- 带BOM的TypeScript文件，Ctrl+D选中首行alpha，再次Ctrl+D追加第三行alpha；主选区索引为1。
- Ctrl+/注释两个选中行，中间beta行保持；BOM保留开头。一次撤销恢复全文、两处选择与主选区。这补充QA199的有限原生组合。
- Alt+Up向上移动时，首行选择留在原位，第三行移到第二行；保留两个alpha选择和主选区索引，一次撤销准确恢复。这补充QA204/205的BOM、多选和首行边界组合，其他行操作不因此视为全量原生覆盖。
- Ctrl+F将alpha带入文件内查找；Escape后Ctrl+Shift+R带入全局搜索。真实后端在2个文件找到110002处匹配，共551页，包含10,890,000字节大文件。最初误用Ctrl+Shift+F无动作，核对当前默认快捷键后纠正，不记产品缺陷。
- 打开110001行、10,450,000 UTF-16字符的TypeScript文件，首尾完整且可滚动；Ctrl+End到达末尾，语法颜色、中文、行号与正文正常，未编辑该文件。

## 有限滚动测量

四次分开的原生scroll（600、600、600、-600）每次后立即截图检查。CodeMirror可见行随位置更新；最后scrollTop864px，源码完整。通过只读CDP trace，以完整结果ID、DAMAGING、唯一Presentation、Display::FrameDisplayed和首事件ID一致确认4次呈现，耗时12.729–23.716ms，中位21.449ms；trace无数据丢失，EventLatency和ScrollJank配对问题为0。

这不是连续快滚：输入之间有检查间隔，trace的14–22秒更新间距是本次分步操作间隔，不能当作应用卡顿。仅4个样本，没有旧版对照，不外推全列表、其他文件形态、实体鼠标或长期负载。保留QA008/034和QA193其余原生性能范围。

## 新观察、恢复及证据

带BOM首行const未着关键字色，后续同词正常；立即登记QA207待核查，下一项同步后确认词法边界并修复。没有将配色观察等同于正文损坏，QA193父项继续。

所有编辑均通过原生撤销恢复且未保存。正常关闭后，第一轮检查尚有2个WebView身份退出中；随后按PID与创建时间核对8个身份全部自然退出，9477无监听。HEAD/refs/index/status/remotes/config、两个文件和个人settings哈希与基线一致，专用settings已归档移除。没有终止其他窗口。

证据目录`E:/IDEAproject/gitx/test-results/qa193-editor-combined-20261201`：commands-open/two-selections/multi-comment/comment-undo/boundary-move/move-undo/selection-find/selection-global-search/large-open/large-end、trace/result/analysis/observations、target/baseline/restored/process-exit及脚本。原生界面输入全部使用Computer Use，CDP只读观察，未注入编辑器状态或合成页面输入。

QA206功能提交已推送且远端完整SHA一致；精确CI46582948947前端/Rust全部成功，日志已归档在其独立证据目录。占位E2E不计测试。本组新增QA207待核查1项、完成上述验收范围，已知未关闭11项；未重跑未变化产品的整套回归。

## 0.1.66补验：大文件滚动仍为有限样本

QA217交付后再次fetch并ff-only整合master26028de/交付dba1839成功，无新提交且工作区干净。复用本项最终0.1.66程序，SHA256 `47a8908afdc15201f2c76ffc9ff61a46dd90c17d0aced139506cc947c246fe70`，另建无remote fixture/profile与专用设置。原10.89MB/110001行TypeScript fixture完整读取，包含10,450,000 UTF-16字符，滚动前后全文SHA256一致。源代码无新增修改。

共四次分步Computer Use滚动，每次立即刷新截图，观测代码行和语法高亮随位置更新。传入scrollY为10800、10800、-5400、10800，但本次接口调用并未形成连续输入流，不能由参数值推算输入事件数或实际位移。最终scrollTop864px，可见row000049–row000073；未出现当前稳定视口空白，但未逐帧排除全部中间画面。

只读trace自UTC11:07:06.611采集，11:09:06.649到达120秒安全上限自动停止（stoppedByFile=false）；输入调用前两次在11:07:33.010和11:07:58.988开始，后两次在11:18:20.639和11:18:34.184，位于采集之后。**只统计前两次**：2个真实Builder/Wheel，另外2个是合成结束事件已排除；2个严格呈现样本为11.384、22.127ms，原始输入到renderer处理结束0.827、1.484ms。trace无数据丢失，异步配对异常0。26.47秒的入口间隔来自两次分步操作的间隔，不能记作程序停顿；后两次没有trace呈现结果。

严格匹配仍要求完整result/event ID、唯一Presentation、DAMAGING及Display::FrameDisplayed同时间戳；不以工具返回或renderer处理结束冒充画面已呈现。这一组只补当前0.1.66的有限行为，未完成连续快滚验收，不为扩大样本重复同一分步方案。QA193、QA008/034继续保持部分验证状态。

正常关闭后7个PID/创建时间身份自然退出，9489无监听，fixture文件/HEAD/refs/index/config及个人settings与基线一致；专用settings已归档移除。证据位于`E:/IDEAproject/gitx/test-results/qa217-fold-indent-budget-20261201/scroll`：input-calls、opened/after-scroll、wheel-bursts-trace/result/analysis/pipeline/observations、process-identities/process-exit/restored。trace SHA256为`ecbae7e9129975500e19485b85800a74793719248c993410c3a33746c7088d7a`。未安装新版本，也未把有限样本计作新缺陷。
