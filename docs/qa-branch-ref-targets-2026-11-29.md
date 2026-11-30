# QA182 分支菜单的完整引用目标

日期：2026-11-29。开始前读取统一台账并 fetch、ff-only 整合 master 与交付分支，干净基线 `080944f8a5775e405e7fa33a65c587845429aab6` 包含 master `0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`，版本0.1.61。全程主线程，安装版未更新。

## 发现与修复

分支面板与顶部弹出菜单虽然持有 RefEntry.fullName，却在查看历史、比较、新建起点、合并及变基时使用短名。同名标签会参与 Git 修订解析，导致选中分支后展示/操作另一引用。面板高亮也按短名匹配，可能同时点亮同名分支和标签；独立保留的旧点击还会在筛选改变后残留。

在无 remote 的隔离 Git 仓库中建立 main/topic 两个分支和同名标签，再加入 origin/topic 远程跟踪引用及同名标签。真实 Git 命令确认：

- `log topic`、`log origin/topic` 读到 root 标签，完整分支引用读到 topic-change。
- `main..topic` 比较为空，完整分支范围包含 topic-change；反向范围包含 main-change。
- 从短名 topic 新建分支报 Ambiguous object name，完整引用成功。
- 从 root 合并短名 topic 报 Already up to date；合并完整分支引用正确快进。
- 以短名 main 为 upstream 变基未包含 main-change；改用完整引用后包含，且仍检出指定本地分支。
- 从短名 main 创建标签落到 root；从完整当前分支引用创建标签落到 main-change。

修复让上述所选修订统一传递 fullName；当前分支通过共享函数限定为 refs/heads/，detached HEAD 使用 HEAD，不把短 SHA 当成分支名。Checkout and Rebase 的 branch 参数继续使用本地分支名称，避免改变 Git 的检出语义。改名、删除、复制名称、拉取参数与原有仓库生命周期保护保持。Log 高亮仅跟随完整筛选，清空/改筛选后同步更新；手动短名筛选继续遵循 Git 解析规则，不据此猜测高亮行。

中英 Pages 已补同名引用说明。没有新增动作或快捷键，无须添加重复快捷键设置。

## 验证

证据目录：`E:/IDEAproject/gitx/test-results/qa182-branch-ref-targets-20261129`。

- 新增34项真实 BranchesPane/BranchesPopup 与 branchesStore 组件回归：本地/远程/标签目标、比较双方、创建起点、合并/变基、检出参数、detached 和高亮生命周期。旧32失败/2原有标签起点对照通过；修后相关5文件109项通过，格式整理后最终两文件55项通过。
- 完整前端234文件、2890项通过，4项既有 skipped。首次全量发现旧大列表测试仍期望短名，更新后又暴露夹具 fullName 不是有效命名空间；已把该夹具改为真实 heads/remotes/tags 格式，再次完整通过。两个失败日志保留，不把测试装配问题计为产品缺陷。
- 类型/Vite、双语 Pages、相关 oxlint、diff 检查通过。Vite 原有大 chunk 提示保留。本轮无 Rust 产品修改，不重复本地全 Rust 或 Windows 构建；远端 CI 单独记录。
- Chromium 真实 Vue/Pinia、LogView、分支面板/弹出菜单、比较/新建弹窗，通过本地适配器执行真实 Git。最终中英、深浅色、新旧两版共36条记录：12次单击、8次比较、8次交换方向、8次创建分支。旧版分支单击读到标签且两个同名行高亮，修后只显示所选分支历史且仅一行高亮；两种菜单比较和交换方向保持正确结果。旧4次创建因歧义失败，修后4次创建均落到预期 topic SHA，未勾 Checkout 时 HEAD 保持 main。
- 浏览器无 pageerror，最终 server/浏览器正常退出，1482端口无监听。初版缺少扩展名解析/TooltipProvider、随后加入真实详情读取时过早断言任务已结束，均已修正并完整重跑；日志保留。截图复查后补齐 Splitpanes CSS 与真实 Git 详情，再完成上述最终36条记录，早期样本单独归档。

本地适配器使用实际 Git CLI，但不是 Tauri IPC/原生应用验收；浏览器合并/变基目标由组件回归验证，实际 Git 语义由独立命令实验验证，不能拼接成原生完整操作证据。本项未启动新原生程序。旧终端权限现场11个进程身份保持，个人 settings SHA256保持 `1ce741747aea8fbddeb9542177a5b86028c7854f0b9b20edc3d7b7a8d919a910`，未操作其界面或授权提示。

## 交付与剩余

提交前再次 fetch、整合两分支成功，无新提交。新增并解决 QA182 一项，原9项持续事项及七项目标继续；数量不是全部潜在问题。独立提交推送，完整 SHA 与 CI 结果随后补记。用户安装版未更新，原生同名引用组合仍可在后续同版验收补充。

首版功能`87ebfc2002bf23e0259b2449c2e39c8f35cbb973`首次推送成功，远端完整SHA一致；精确CI `46224503574`全部成功，前端测试/类型/Vite/bindings和Rust工作区/应用lib测试、fmt/Clippy/编译通过，echo占位不计真实E2E，完整结果在`ci-first.json`。

交付后逐项复核短名调用，发现顶部 New Branch 按钮仍通过另一函数传当前短名，首版覆盖了右键新建但遗漏该入口。立即在同一QA182重新登记，fetch整合两分支无新提交后补修，不另设编号。新增2项（当前分支同名、detached短SHA）在首版2失败/原34通过；修后顶部也复用currentRevision。最终新增总36项，完整前端234文件2892项通过/4既有skip、类型/Vite和lint通过。

浏览器重新完成整组40条记录：原36场及中英新旧顶部创建4场。旧顶部2场歧义失败，修后2场实际创建落到main-change，右键4场仍落到topic-change，均未切换HEAD。`browser-results.json`为最终40场，首版36场留`browser-36-complete.json`。原生边界、旧终端现场及安装版说明保持。补修独立提交推送，远端完整SHA及最终CI另存证据目录，不将首版CI冒充补修CI。

补修`dcfae3ad032c9325d057eba7a218a49fdf2784d5`首次推送成功，远端完整SHA一致；精确CI `46224854203`全部成功，前端测试/类型/Vite/bindings、Rust工作区及应用lib测试、fmt/Clippy/编译均通过，echo占位不计E2E。最终逐步结果保存在`ci-final.json`，没有据旧日志编造本轮Linux数量。下一轮以同一产品独立构建补原生操作，结果另记。

## 0.1.61 原生续验

本轮开始和提交前同步检查 master 与交付分支，产品基线为上述补修 `dcfae3a`，包含 master `0bbec81`。独立 Windows debug/no-bundle 构建成功，程序 SHA256 为 `ebc7c5e3fd60d9286cb192d751ec28563cbe73d4880dc934ec62aa021b4a0ce1`；使用专用 identifier/profile 和无 remote 隔离仓库，没有替换用户安装版。证据目录：`E:/IDEAproject/gitx/test-results/qa182-branch-native-20261129`。

隔离仓库 main/topic 从 root 分叉，远程跟踪引用 origin/topic 指向 topic；main、topic、origin/topic 三个同名标签全部指向 root。原生操作和磁盘核对结果如下：

| 操作 | 原生及实际 Git 结果 |
| --- | --- |
| 单击本地 topic、远程 origin/topic、标签 topic | 筛选分别为 `refs/heads/topic`、`refs/remotes/origin/topic`、`refs/tags/topic`；前两者显示 topic-change/root，标签仅显示 root。 |
| 本地 topic 比较当前 main，再交换方向 | 两侧分别显示正确的 topic-change/main-change，交换后方向正确；读取时可见 Comparing/Loading，结束恢复 Idle。 |
| 顶部 New Branch，保持 Checkout | 起点显示 `refs/heads/main`；创建 qa-native-current 并检出，实际落在 main 提交 `8fc70d5`。 |
| topic 右键 New Branch，取消 Checkout | 起点显示 `refs/heads/topic`；qa-native-topic 落在 topic 提交 `49eb1e4`，HEAD 保持 qa-native-current。 |
| topic 右键 Merge into Current | 生成 `76f74ff`，两个父提交依次为 main `8fc70d5` 和 topic `49eb1e4`，main.txt/topic.txt 同时存在且内容准确；原始分支和标签保持。 |
| main 菜单 Checkout；qa-native-topic 菜单 Checkout and Rebase onto Current | 检出时顶部及任务队列显示 Checking out；变基后当前分支是 qa-native-topic，新提交 `5562e6e` 的父提交为 main `8fc70d5`，两份文件内容正确，出现 Rebase completed 并恢复 Idle。 |
| 双击 main | 检出并按完整本地引用筛选；HEAD、index 树、工作文件哈希和干净状态恢复基线。 |

`created-verification.json`、`merged-verification.json`、`rebased-verification.json`、`restored-verification.json`记录各阶段的提交、父提交、引用及文件哈希。仅新增测试分支和应用安全备份引用，原始 main/topic/远程跟踪/标签保持。截图与 AX 分别保存到同目录；一次 UI 输入被其他窗口遮挡而拒绝，激活准确测试窗口后重新观察再执行，没有将失败调用当作产品缺陷。

程序通过自身关闭按钮退出，7 个记录的应用/WebView 进程身份全部回收。旧终端权限现场 11 个身份保持；个人 settings SHA256 保持 `1ce741747aea8fbddeb9542177a5b86028c7854f0b9b20edc3d7b7a8d919a910`。专用 settings 已归档再移除，见 `exit-verification.json`。

本轮新增确认缺陷 0、产品修改 0，补齐上述原生范围；不把普通路径成功扩大为所有冲突/失败/跨项目竞态、所有菜单组合或整版全量复测。首版“本项原生未启动”的历史边界由本段有限范围补充，自动回归和真实浏览器证据仍保留各自范围。QA182 已关闭，原9项持续事项和总体目标继续。
