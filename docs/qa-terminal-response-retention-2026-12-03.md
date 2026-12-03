# QA245：终端结束后的异步响应与会话释放

日期：2026-12-03。开始前读取统一台账，首次普通Git直连fetch遇到443超时，重试成功并ff-only确认master `f66f8935eb186300d4c2617266b311ce29bf6fee`及交付 `ca01a813195d329a50104492753589230e9c24b2`均已包含，工作区干净。全程主智能体，命令范围禁用代理，没有修改系统代理。

## 问题与修复

TerminalConnection对read/write/resize直接await外部Promise。关闭、自然退出或输入故障会停止后续工作，但未返回的旧请求仍通过异步调用栈保留连接、sink、会话及排队输入。关闭成功后界面已移除，挂起请求仍可使已关闭对象无法回收。这是受控挂起IPC条件下复现的资源保留问题，不能推断普通ConPTY关闭必然泄漏，也不是全部内存增长的归因。

复用已有独立`cancellableWait`，连接仅登记当前read/write/resize的取消句柄，响应结束后移除。在显式关闭、自然退出和故障结束时统一结束这些前端等待及解析等待，释放后续调用栈；迟到拒绝仍被消费，不重新读取、续发剩余粘贴或报告旧错误。读循环、串行输入和尺寸合并最多各保留一个当前等待。

open和close继续等待真实后端结果：迟到open必须释放实际PTY，关闭失败仍保留id供显式重试，重复close仍共享同一个真实关闭结果。没有增加超时、自动重试或把取消前端等待当作后端关闭成功。Rust实现未修改。

## 回归与回收证据

证据目录：`E:/IDEAproject/gitx/test-results/qa245-terminal-waits-20261203`。

- 新增4项持久行为回归：关闭/输入故障后，读循环无需旧read返回即可结束；关闭失败后的两种迟到响应不影响显式重试，重试仍必须等待真实close完成。旧实现4失败、原30项通过；修后全部通过。既有Unicode分片、背压、迟到open、尺寸合并、部分写入失败和关闭重试等保持通过。
- Node显式GC对照：read/write/resize各3个挂起请求，在close成功后旧连接与会话全部保留，修后全部释放；三类已完成对照均释放。修前堆中9个QaSession，非weak根路径经过持有的Promise→PromiseReaction→Generator→TerminalConnection→sink；修后数量0。见`before/after.json`及对应堆快照、路径。
- 六组退出/故障补验：read+输入故障、write+自然退出/读取故障、resize+自然退出/读取故障/输入故障。每组3个挂起请求和1个完成对照；旧18组对象保留，修后18组对象全部可回收，6组对照均释放。见`lifecycle-before/after.json`。
- 完整前端274文件、3856项通过、4项既有跳过，125.55秒；类型检查、Vite生产构建、修改文件lint和格式检查通过。Vite已有大chunk提示保留，没有据此新增缺陷。

GC探针与模拟后端只验证对象可回收性，不代表自然回收时延、真实IPC丢响应概率或全应用无泄漏。诊断脚本与堆快照归档在忽略的证据目录，不进入普通测试集合。

## 真实组件与Windows PTY

真实TerminalView、xterm/FitAddon、样式、菜单、翻译和TerminalConnection在Chrome中运行，仅替换workspace、剪贴板及后端响应。英文浅色/中文深色，三类挂起响应，按钮关闭/组件卸载，共12场修前修后对照：旧版每场Session、xterm、Connection和DOM均保留；修后全部可回收。之后统一拒绝迟到响应，没有新调用、页面错误或未处理拒绝。见`browser-before/after.json`。

初版浏览器回收断言受Vue开发模式的临时devtools replay buffer保留对象影响，堆路径经开发缓存到vnode/DOM事件闭包，不能用它认定修复失败。正式场在挂载前等待该缓存失效，再运行完全相同的旧新对照。初版JSON、失败日志与堆路径保留，不计正式回收证据。

另复用[真实ConPTY联合桥](qa-terminal-ui-bridge-2026-12-01.md)，核对当前后端生产部分与桥源码仅换行编码不同，规范化SHA256 `485236a76d20b38037db7964a36b961cad1056ad9a4e87b6b4e0a158f3c17ce3`，桥程序SHA256 `6883d9ac3c07f793d9700a70f85d603c20c6bd26163fff3e2635a1e4e678285a`。没有模拟PTY读写结果，使用当前修后的前端连接。

英文浅色逐个关闭、中文深色组件卸载两场均验证目录变化后的新会话、隐藏期间持续输出、恢复后768KiB粘贴发送中的关闭。首次close时分别已开始2/4个8192字符分片，1次写入未返回，剩余输入未发完；关闭后无新写入，英文场另一会话仍能产生新的命令输出标记。manager移除、writer/master释放、output引用回到观察基线。每场5个PTY/子进程身份在桥退出前消失，随后桥与其conhost退出，共7身份无残留；正常退出码0，未触发watchdog。两个真实xterm在两次显式GC后均不可达。

这是浏览器组件与Windows PTY的联合证据，未经过Tauri命令包装或原生WebView，不等同于原生界面验收。持续输出与未完成发送已验证，不声称本轮持续输入输出饱和；GUI未输入Shell命令，标记/输出程序由CLI测试桥发送。测试空目录保持为空、个人settings保持，测试浏览器和服务已退出；未操作旧`gitx-terminal-flood-068.exe`。

## 构建与交付

独立Windows debug/no-bundle构建通过，Rust编译3分33秒，产物`gitx-qa245.exe`及SHA256保存在`verification.json`，identifier为`app.gitx.qa245terminal20261203`。本项未启动原生实例，用户安装版未更新。第一次构建因当前PATH未包含隔离Rust工具链而未开始编译，使用仓库已有隔离cargo/rustup后成功，原日志保留。

后续原生补验更正：上述产物首次启动时只显示本地目录索引。原因是诊断配置将绝对Windows路径写入frontendDist，被解释为URL；因此上述记录仅证明编译通过，不能据此称产物可运行。源码、前端回归和真实ConPTY联合证据不受此诊断配置影响。补验沿用仓库原相对路径重新构建，已通过实际Tauri/WebView中的输出期间菜单/切换/关闭、空状态重建及带双会话退出，详见[原生记录](qa-terminal-native-lifecycle-2026-12-03.md)。没有在原生WebView注入挂起IPC或执行GC探针，相关回收结论仍以本报告旧新受控证据为准。

977处QA报告链接、旧新对象回收记录、两场真实PTY身份/资源/夹具及个人settings核验通过，1518/1525端口无监听，本轮桥进程已退出。文档检查、中英文VitePress构建和diff检查通过。

提交前再次普通Git直连fetch及ff-only整合两分支成功，无新提交。本轮新增并解决QA245；原10项长期验收与七项目标继续，已知事项数量不是全部潜在问题总数。[QA174](qa-terminal-clipboard-retention-2026-11-29.md)处理的剪贴板保留路径保持独立，本项补齐连接响应路径。提交、推送和精确CI结果在统一台账补记。

功能提交`f840dd9eb53d0dc3569c90a02c04aa866d79565b`普通Git直连首次push成功，ls-remote完整SHA一致。精确CI `47121556103`前端与Rust全部成功；包括前端测试/类型/Vite/bindings、Rust工作区及应用lib测试、fmt/Clippy/编译，E2E echo占位不计实际验收。首次watch API查询超时，重读同一run后继续等待成功，没有重跑CI。最终JSON与日志已归档。交付补记前再次fetch/ff-only确认两分支无新增；安装版未更新。
