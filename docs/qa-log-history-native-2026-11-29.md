# Log、文件历史及修订浏览原生补验

日期：2026-11-29。开始前读取台账、fetch并ff-only整合master与交付分支，基线`ef4df77dc580fd5a6c8ade9906bc00e86875c4b0`包含master`0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`；提交前再次同步无新提交。全程主线程，产品代码没有修改，用户安装版未更新。

本次补充[QA168较早分页](qa-log-older-page-2026-11-29.md)、[QA171文件历史分页](qa-history-pagination-2026-11-29.md)和[QA172读取任务](qa-history-jobs-2026-11-29.md)的原生交互证据。当前产品目录及依赖锁文件与a8607a3无差异，复用该版0.1.61独立程序，SHA256为`95f3b584cdef79105229463e0d587ffdeb9b641e7ccecf97cecdbff41e8a03e5`。基线精确CI `46238687966`已全部成功，echo占位不计E2E；本轮仅修改验收文档，不重复宣称执行产品全量测试或构建。

## 环境与证据边界

独立profile、settings及无remote仓库，中文浅色，关闭自动fetch和Log索引。夹具1250条提交（0000–1249）；文件从1020起有230条历史，在1130由`src/history-old.txt`重命名为`src/history-current.txt`。每版保留20行共同正文，确保Git可以跟踪重命名；标签qa-history-middle指向0599。

原生Tauri IPC和Rust实现调用真实Git。专用Git代理只对一次匹配命令受控等待，再原样委托Git；用于观察加载与任务生命周期，没有替换结果或在浏览器中模拟IPC。五次等待均主动释放，没有触发105秒超时。等待时间、工具调用耗时及截图采集时间均不作为自然性能或呈现帧时间。

截图在本轮工具记录中，磁盘保存AX、窗口身份和时间；不将AX文件称作截图文件。快速刷新后的首次AX有时早于截图更新，另取稳定状态后才判断结果。

## 原生结果

| 范围 | 操作与结果 | 主要AX证据 |
| --- | --- | --- |
| Log远处定位 | 定位qa-history-middle到0599（`ce4dbf0025914cd827c45c2eee1525ca67717ec4`），详情正确 | `log-located.json` |
| 更早分页 | 捕获`log --skip=749 --max-count=102`等待；较新分页入口禁用、状态栏显示任务；释放后0599选择/详情保持、队列清空 | `log-more-waiting.json`、`log-more-complete-ready.json` |
| 较新与最新 | 加载较新提交后保留0599阅读位置及详情；返回最新提交后显示1249与其文件 | `log-newer-complete.json`、`log-return-latest.json` |
| 历史与差异两阶段 | 从文件右键显示历史；等待时刷新禁用，队列显示读取文件历史和仓库；列表完成后切换为修订差异任务，没有遗留历史任务；释放后显示1248→1249真实diff | `history-first-jobs.json`、`history-diff-jobs.json`、`history-first-ready.json` |
| 跨重命名分页 | 两次加载更多后到达末页，历史加载更多消失；拖动滚动条到最早1020，显示旧路径，选择后diff为首次创建的21行 | `history-page-three.json`、`history-oldest-visible.json`、`history-oldest-diff.json` |
| 历史变化保护 | 刷新回首100条后，由CLI实际新增1250，再点加载更多；显示历史变化提示、刷新/重试入口，保留原列表、1249选择和1248→1249差异 | `history-changed-rejected.json` |
| 刷新恢复 | 点击刷新，新1250与1249→1250差异出现，错误清除；继续两页到末尾，旧路径1020仍在 | `history-refresh-new-tip.json`、`history-refreshed-page-three.json`、`history-refreshed-old-path-settled.json` |
| 修订目录 | 从Log右键浏览1249；等待时目录加载、刷新禁用，队列包含根目录、完整修订与来源仓库；释放后显示readme/src并清空任务 | `revision-directory-waiting.json`、`revision-directory-queue.json`、`revision-directory-complete.json` |
| 修订正文与关闭 | 进入src并读取正文，队列给出路径及完整修订；请求未结束时关闭标签，任务保持；释放后任务清空、旧标签未重开 | `revision-blob-waiting.json`、`revision-close-reading-task-kept.json`、`revision-close-task-finished.json` |
| 重开对照 | 重开同一修订、进入src并读取文件，正文为1249而非工作区1250，队列为空 | `revision-reopened-body-complete.json` |

Git独立核对变化前230条、变化后231条完整历史；原生证据覆盖首尾、连续分页结束、旧路径和实际diff，不声称从虚拟列表AX收集了每一条唯一SHA。完整逐SHA分页比较沿用QA171的真实GitRunner证据。本次只验当前分支模式，“所有分支”仍沿用原自动和浏览器范围。

原生Log较早分页的普通流程缺口已有本次证据；两次读取间强制移动历史的全部竞态仍由QA168自动/真实store证据覆盖。本次没有重跑[QA169后台多页刷新](qa-log-refresh-pages-2026-11-29.md)的全部竞态，也没有以watcher看到新增提交替代该项验收。滚动条拖动成功仅证明可达末尾，不替代滚动帧时间分析。

## 恢复与交付

外部测试提交为`25e03fc5e9c26da55f40d941565eda03b914028f`，父提交为基线`26208081d4da4733cdbe69b283b52e4cd8c405ac`。关闭原生窗口后，核对当前SHA/父提交、无remote和干净工作区，再恢复自建夹具；HEAD、全部refs、索引树、1250提交、230条历史、文件字节、config及个人settings与baseline逐项完全一致。测试提交保留于本地reflog。

7个记录的应用/WebView身份自然退出，旧终端现场11个身份仍匹配；未操作其权限提示。专用settings归档后移除，个人settings SHA256仍为`1ce741747aea8fbddeb9542177a5b86028c7854f0b9b20edc3d7b7a8d919a910`。受控代理及证据保留在测试目录中，产品配置未使用该代理。

双语文档检查、差异检查及579处报告链接核对通过；17份关键AX状态、五次主动释放、二进制哈希和恢复/进程记录已核对。这些数量只表示本报告证据范围，不代表整体完成度。

证据目录：`E:/IDEAproject/gitx/test-results/qa-log-history-native-20261129`。包含夹具准备/变化/恢复脚本、Git代理和参数日志、五组等待/释放记录、原生AX、进程身份、`restoration.json`、`identity-check.json`及证据核对。新增缺陷0、产品修改0；本组原生缺口补齐，原9项及七项目标继续。验收记录单独提交推送，完整远端SHA及该提交CI由交付记录核对。
