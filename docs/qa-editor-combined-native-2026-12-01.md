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
