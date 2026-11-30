# QA007/046：普通Shell子进程中断与关闭

后续[0.1.59原生输入续验](qa-terminal-native-input-2026-11-29.md)已补大段Paste、双Shell Unicode输入取消和关闭隔离；没有运行普通子命令，故本报告对应的原生子命令中断边界仍保留。

日期：2026-11-29（Asia/Shanghai）。开始前读取台账，fetch并ff-only整合master与交付分支成功；基线`0497810039b30cd067054ef589516ecbc8f9cc38`包含master`b5987aea07606de7b98d01f7648db8b62f68f4ce`，无新提交。全程主线程。

本轮补齐当前Windows中普通Shell子进程的有限联合验证：cmd和PowerShell直接启动系统ping，Ctrl+C结束子进程后原Shell继续响应；关闭带有嵌套PowerShell/ping的会话时，Shell、子进程与对应ConPTY均在测试桥退出前回收，另一会话继续响应。新增确认缺陷0、产品行为修改0，新增两个Windows回归。用户安装版未更新。

这与[此前原生控制信号](qa-terminal-control-2026-11-29.md)的AttachConsole客户端不同：本轮子进程实际由Shell启动，按PID、创建时间、路径和父PID确认拓扑。但输入由当前`TerminalConnection`经过CLI适配器进入真实`TerminalManager`，未经过原生xterm键盘控件、Tauri命令包装或GUI粘贴，不把两类证据拼成一次端到端原生测试。

## 四场真实子进程验证

| 场景 | 确认的运行关系 | 结果 |
| --- | --- | --- |
| cmd中断 | cmd → 系统ping | loopback回复后发送ETX；ping退出、cmd保留，并执行新的输出命令。 |
| PowerShell中断 | PowerShell → 系统ping | 同上；PowerShell恢复提示符，并执行新的输出命令。 |
| cmd关闭 | cmd → 独立PowerShell → 系统ping | 运行中关闭会话，三个进程和ConPTY退出；另一个cmd继续响应。 |
| PowerShell关闭 | PowerShell → 独立PowerShell → 系统ping | 同上。 |

ping只连接`127.0.0.1`。通过实际`TTL=`回复确认运行，Shell输出标记由字符串拼接或cmd转义构造，完整标记不出现在输入中，避免输入回显冒充命令执行。每场另一会话在主会话运行期间及中断/关闭后均执行标记命令。

四场分别记录7、7、8、8个进程身份，包含每场测试桥及其启动时conhost两个身份。显式关闭两个会话后，只剩与启动基线相同的两个测试宿主身份，随后shutdown退出0，全部原身份消失。对应会话registry已移除、writer/master已释放，输出队列引用数回到1，证明读取线程已释放其引用。没有前端错误或意外退出回调。

测试桥以KILL_ON_JOB_CLOSE Job和50秒watchdog兜底，外层45秒限制；四场均未触发。PTY退出证据在正常shutdown之前取得，不把Job兜底清理算作产品回收。动作时间包含CLI/系统观察成本；Date.now毫秒分辨率下两次close记录为0，不解释为用户端到端延迟或“瞬时关闭”。

## 持久回归与验证

`src-tauri/src/terminal.rs`新增Windows专用cmd及PowerShell各一项回归：等待真实loopback回复、发送ETX、等待测试会话自己的提示符，再确认新的命令输出。使用临时目录，超时/失败先关闭会话再报告断言；输出线程处理分片的光标查询，退出后停止；没有改用户Shell配置或个人设置。

初稿在ETX后立刻发送下一命令，PowerShell场超时；日志明确显示ping统计、Control-C和恢复的提示符。Shell中断过程会清除过早到达的输入，外部联合测试等待子进程退出后输入则通过。回归修正为等待确定的提示符、消费已匹配输出，不用固定sleep或重复发命令掩盖问题。初稿日志保留，不记为产品缺陷。

最终终端9项通过（包含新增2项），完整Windows应用lib78项通过/1既有ignored，`cargo fmt --check`及含测试的Clippy通过。Pages检查通过（中英各22页、79命令、33设置、318链接、18图片），证据脚本核对四场/生产源码/旧fixture与settings及本地报告链接，`git diff --check`通过。生产代码无变化，不重复Windows应用打包，不用原有完整前端结果冒充本轮重跑。Linux不运行这两项Windows测试。

## 原生现场与剩余范围

本轮仅只读检查旧`gitx-terminal-input.exe`窗口2035370，截图仍显示“http://tauri.localhost 想要查看复制到剪贴板的文本和图像”，未操作提示。原11个身份仍匹配，fixture的HEAD/index/status/文件及个人settings核对保持。旧现场未收尾，大文本粘贴未取得实际到达证据，仍按[联合背压报告](qa-terminal-backpressure-2026-11-29.md)保留；没有新建原生实例。

普通子命令的后端及当前前端传输组合不再列为完全未测；原生普通子命令中断、大输入/输出组合、终端精确呈现、旧Windows与其他Unix、长期资源边界继续。QA007/046及原9项、七项目标保持进行，不新增QA173，也不把验收边界当作已确认缺陷。

## 证据与交付

证据目录：`E:/IDEAproject/gitx/test-results/qa-terminal-shell-20261129`。包含四场完整终端输出/JSON、执行与校验脚本、原生身份核对、基线、真实产品副本和桥程序；前端连接在本轮由当前源码构建。桥源码生产部分与当前`terminal.rs`逐字节相同，仅附加只读诊断；新增测试位于`cfg(test)`中，不影响生产部分一致性。

终端源码原始SHA256为`5b44d4be9118972c58037d3db4a29d25b75825312121abf615b5fa89d3d1eef1`；当前前端连接SHA256为`be482c3938a11a1b46f00a4322bee5c128e8dccc49dec46d11200c13ad1678d8`；复用桥程序SHA256为`6883d9ac3c07f793d9700a70f85d603c20c6bd26163fff3e2635a1e4e678285a`。原始源码哈希包含新增前的既有测试；新增后以`cfg(test)`之前生产部分逐字节核对，不称整个文件哈希保持。

提交前再次fetch并ff-only整合master/交付分支，无新提交。独立提交推送本轮回归及验收证据，提交完整SHA与远端核对结果另记。

测试/报告提交`1dbce7b586ba624f702c6c5e0d12990a96906ae8`首次推送成功，远端完整SHA一致，无凭据提示。精确CI run `46197692197`全部成功：前端2746项/4既有skip，Linux应用lib73项，原工作区Rust测试、fmt/Clippy、类型/Vite/bindings及编译通过；echo占位不计E2E，两项新增Windows测试由本机运行。CI JSON和两组日志已归档，补记前再次同步两分支无新提交，最终508处报告链接与现场核对通过。原9项和整体目标继续。

交付补记首次推送遇到schannel TLS握手失败，没有凭据提示；原测试/报告提交已在远端。使用原网络配置重试补记推送，完整SHA与远端核对结果保存在`delivery-notes.json`。
