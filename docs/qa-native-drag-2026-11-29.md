# 原生拖放输入与滚动条续验

日期：2026-11-29；全程主线程。开始前及提交准备前均 fetch 并 ff-only 整合 master/交付分支，基线 `ae36e6dd7d71a7d167c5909c85662b37eaf5e396` 包含 master `b5987aea07606de7b98d01f7648db8b62f68f4ce`，无新的远端提交。本轮补验 QA009，没有新增确认缺陷或产品源码修改。

## 现场和方法

复用 [QA174](qa-terminal-clipboard-retention-2026-11-29.md) 产品提交 `25c2fc5d518a6d8d1f8ecb90bc5d603f1d043453` 的 Windows debug 程序；当前 HEAD 仅增加交付记录。程序 SHA256：`5d83571f3bf4b31f548e52da57f0bba4227b838f4fa70ef0c11deff86170aecc`。本次没有重新构建或重复运行无关完整套件。

证据目录 `E:/IDEAproject/gitx/test-results/qa-native-drag-20261129`。新建无 remote 的独立仓库，含 source 下两文件、target 下一个文件和 many 下 240 个文件，共 243 个；source/one.txt 保留一处基线磁盘修改。使用独立 WebView profile 和 `app.gitx.qa174terminal20261129` 设置，不修改主检出源码或用户安装程序。

全部点击和拖动通过第一方 Windows Computer Use。仅对专用 WebView 的本地诊断端口 60264 采集 trace 和只读 DOM 几何；后两场添加临时被动事件观察器，记录真实事件的目标路径、按钮及最终状态，结束后移除。不合成事件、不直接调用产品操作，也不通过诊断端口改变选择、文件或窗口。

## 结果与边界

| 操作 | 证据 | 结论 |
| --- | --- | --- |
| File 切换及 source/many 展开 | 截图和后续 AX 显示实际文件树及子项 | 通过有限操作验证；紧接输入的 AX 有时仍显示旧状态，不以它量化响应时间 |
| one.txt 拖到 target，第一场 | trace 有 dragstart、dragenter、dragover、dragleave、dragend，无 drop；无确认框，磁盘路径不变 | 已证实输入触发拖动，但未完成移动 |
| 第二场加入目标观测 | 真实 dragstart 来源 source/one.txt，dragenter/dragover 目标为 target，effectAllowed 为 copyMove；无 drop | 排除“完全没有开始拖动”，尚不能确定产品或输入时序根因 |
| 第三场修正观察时机 | dragenter 到达 target 时 buttons=0，此场没有 dragover/drop，随后 dragleave/dragend；文件不变 | 该输入未形成持续按住后的有效放下，不能当成正常用户拖放失败的确定证据 |
| 两次标题栏拖动 | 第二场 mousedown 命中带 data-tauri-drag-region 的 HEADER；screenX/Y 前后均 138/131，窗口仍 1280×800 | 没有确认位移，保留 QA009 待补验，不宣称通过或归因产品 |
| 文件树滚动条拖动 | many 展开后从顶部拖到轨道中段；真实 down→scroll→up，scrollTop 从 0 到 3630，scrollHeight=5880、clientHeight=421；截图可见 item-150 至 item-167 | 本窗口/列表的原生滚动条拖动通过；不外推所有列表、连续性能或标题栏 |

三场 trace 均正常结束、无 dataLossOccurred；文件拖放都没有 drop。它们是递增观测的三场，不是把相同无效果输入重复记为通过。第一场提供事件类型，第二场补目标路径，第三场纠正完成后状态的读取时机并补滚动条。当前工具只有起止点拖动，无法指定按住时间；后续文件移动与拖窗需要能够控制完整路径/停留时间的输入或人工复现。既有[右键移动和草稿保持](qa-file-move-native-2026-11-26.md)不替代拖放验收。

第二场观察器使用 capture 回调中的 queueMicrotask，读到的 dragstart effectAllowed 仍为 uninitialized，说明不能假定该微任务晚于产品的后续处理。因此不依据第二场 defaultPrevented=false 认定产品拒绝目标。第三场改为下一任务读取，dragstart 可见 copyMove，但没有 dragover 可供判断。这个诊断局限已保留，不通过源码推断填补缺失实测。

开始时一次 AX 点击报告 `coordinate input geometry is unavailable`；刷新截图后的坐标点击后来可见 File 面板。输入后立即读取的 AX 数次滞后于随后截图，已以实际截图/事件/磁盘联合核对，不把它登记为产品卡顿。关闭窗口后立即读取返回 `window is not a usable app window`，后续进程和端口核对证实正常退出。

## 收尾与交付

8 个记录的测试程序/WebView 身份按 PID、创建时间核对均自然退出，60264 端口关闭；专用设置逐字节归档后移除。243 文件哈希、HEAD、index tree、status 和个人 settings 与 baseline 完全一致，无需恢复文件。旧终端测试的 11 个身份保持，本轮没有操作其权限提示或清理旧现场。

证据包含 target/baseline、三个 ready/result/trace、两份 events、trace-analysis、进程身份、exit-verification、verification 和归档设置。截图/原生动作及调用时刻保留在聊天工具记录中；delivery.json 记录最终完整提交与推送身份。

本轮新增确认缺陷 0、产品修改 0；补齐文件树滚动条拖动，缩小文件拖放的输入观测缺口。QA009 的文件拖放、标题栏和其他交互边界仍保留，原 9 项及整体七项目标继续，用户安装版未更新。提交前同步无新代码；文档检查及独立提交推送结果见统一台账。

提交准备检查：双语Pages检查通过（中英各22页、79命令、33设置、318链接及18图片），本轮5份报告520处本地链接核对通过；补齐台账表格后为521处。`git diff --check`通过；30份证据已记录SHA256。旧终端11身份在本轮退出后再次核对全部匹配。

独立交付：报告提交 `99ed37643b0f8d4884c44a940579ae40ea0fe3f2` 首次推送成功，ls-remote 完整 SHA 一致，无凭据提示；精确 CI run `46204740536` 全部成功，前端 2783 项/4 既有 skip、Linux 应用 lib 73 项及原工作区 Rust、类型/Vite/bindings/fmt/Clippy/编译通过。echo 占位不计 E2E。CI 日志、结果和六次原生输入调用时刻已保存在证据目录；补记前再次同步两分支，无新提交，本次仅补交付记录。
