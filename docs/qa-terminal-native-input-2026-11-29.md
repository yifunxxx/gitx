# QA007/046：当前版本原生终端文本输入续验

日期：2026-11-29（Asia/Shanghai）。开始前读取台账并fetch，快进至master `74043531e85fa55cd43d267da53b8a80340622f4`（0.1.59）；已含QA177功能及交付记录，远端同名交付分支已合并删除。本轮全程主线程，用户安装版未更新。

本轮补齐应用Paste入口的大段文本到达、两个Shell的Unicode输入取消、会话关闭隔离及原生进程收尾。新增确认缺陷0，产品行为修改0；QA007现有呈现边界下新增一条待核查观察，不另计为已确认缺陷或已解决事项。原9项及七项目标继续。

## 构建与隔离

当前前端类型/Vite构建通过，终端与剪贴板7文件160项通过；Windows debug/no-bundle构建成功（4分07秒）。Cargo生成的锁文件仅更新11个本地workspace包版本0.1.58→0.1.59，无第三方依赖版本变化。没有把以前完整测试的数量当成本轮重跑。

独立程序`gitx-native-input.exe`，SHA256 `4fa20b205681c9b1d0d54b71c57ebd43f282affb83443d4c777cd8a5189cb177`；identifier `app.gitx.qa007nativeinput20261129`，全新WebView profile，独立无remote的3文件仓库。原生界面操作均通过Computer Use；没有GUI输入Shell命令、修改Shell启动配置或自动处理权限请求。

旧`gitx-terminal-input.exe`及其11个进程身份保持，未操作旧剪贴板权限提示。本轮当前版本的新profile没有出现该提示；旧现场不能作为当前版本粘贴的阻塞原因，也不能声称旧现场已收尾。

## 原生操作与结果

1. 在文件编辑器打开无换行`payload.txt`，Ctrl+A/C复制32786个ASCII字符：BEGIN标记、8192个四位十六进制编号及END标记。使用终端工具栏Paste，PowerShell显示末尾END；没有按Enter执行文本。
2. 终端右键Select all→工具栏Copy，粘贴到独立`roundtrip.txt`并保存。读取实际保存文件确认最后完整样本逐字一致，长度32786，SHA256 `77691f19b2da6cfe6d7f70b680e276784206a735781df5af0ce14b06a069f890`。随后在编辑器撤销并保存，文件恢复基线。
3. 取消终端选区/输入后Ctrl+C恢复PowerShell提示符；再粘贴`QA007 Unicode 中文 Ω test`，完整显示，直接Ctrl+C取消并恢复提示符。前一长文本场还使用了Escape，故不单独声称该场只靠Ctrl+C取消了完整长行。
4. 新建Command Prompt会话，应用Paste显示完整中文/Ω样本，Ctrl+C取消后恢复提示符。切换回PowerShell保持原会话状态。
5. 关闭PowerShell，原Shell与对应ConPTY两个进程身份退出；cmd及其ConPTY保持。cmd再次粘贴同一Unicode样本仍正常显示，随后取消输入、关闭cmd。两组Shell/ConPTY共4个身份均在应用退出前消失。
6. 正常关闭应用，记录的11个应用/WebView/Shell/ConPTY身份全部自然退出。3文件SHA256、HEAD、index/status、个人安装settings均保持基线；专用settings核对归档后移除。

截图在工具记录中，磁盘往返结果和进程身份核对在证据目录。使用的是文本输入/取消，不是普通Shell子命令运行后的中断，亦没有证明输入队列或输出缓冲在原生场景饱和。

## 待核查观察与证据限制

整份终端Select all复制结果为35行、871415字符，包含34个BEGIN和较早的重绘片段；最后完整样本正确。该现象记录在QA007原有呈现边界下，来源是实际原生复制及落盘文件，可能影响长输入后的历史阅读/复制量。下一步需要区分PowerShell行编辑重绘、ConPTY输出和xterm滚动历史，尚不能据此归因重复发送、内存泄漏或确定产品缺陷。本轮没有为尚未归因的现象修改代码。

最初通过AX读取编辑器选区仅得到可视正文片段及对象占位符，不足以判断完整文本丢失；随后保存测试文件，改用实际字节核对，最终样本通过。AX在若干输入后立即读到旧状态，截图确认已更新，不把瞬时旧AX当作控件失效。

首次点击在窗口尚未取得输入几何时失败，重新选择并Raise后继续；Shell原生下拉层的两个鼠标输入因跨进程弹出层被工具拒绝，改用当前下拉框的Down/Enter完成选择。这些是工具输入限制，未误计产品缺陷。全程未向其他应用输入。

本轮没有精确帧时间/输入延迟采样，不作流畅度性能结论；没有持续输出与饱和输入同时发生，不能替代[联合背压验证](qa-terminal-backpressure-2026-11-29.md)。[普通Shell子进程](qa-terminal-shell-2026-11-29.md)仍是CLI联合证据，其原生键盘路径、旧Windows/其他Unix及长期资源范围继续保留。

## 证据与交付

证据目录：`E:/IDEAproject/gitx/test-results/qa-terminal-native-input-20261129`。包含基线/构建日志、程序及哈希、fixture脚本、完整复制落盘文本、往返校验JSON、分阶段进程身份、退出核对、旧现场身份核对和settings归档。

提交前再次fetch成功，HEAD/master仍为`74043531e85fa55cd43d267da53b8a80340622f4`，无新提交。核对11处本地包锁版本变化、416处本地报告链接、完整落盘样本、分阶段退出及settings归档通过；中英Pages检查、diff检查通过。证据校验脚本初稿使用了本机Python缺少的tomllib，改为逐包文本对照后通过，不计产品故障。

独立提交/推送及精确CI状态随后补记。安装版未更新，整体目标保持进行。
