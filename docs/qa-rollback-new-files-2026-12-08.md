# QA273：新增文件 Rollback 删除确认

## 来源与基线

用户截图中 `demo/annotation_sort_buffer_test_file4.sql` 回滚报 `pathspec ... did not match any file(s) known to git`。期望先明确询问新增文件会被删除，点击继续才删除。

开始前读取统一台账、fetch 成功。独立工作树 `C:/Users/Yifun/.codex/worktrees/rollback-new-files/gitx`，分支 `codex/rollback-new-files` 基于 master `6642ef75`（0.1.74），已包含旧交付分支 `fbf2ed4c`；旧远端交付分支已合并删除。本项开始及构建前同步均无新提交。原目录已有的 QA271 代码、测试及台账保留，不混入本项。全程主线程。

## 根因与修改

原回滚对所有选择调用 `checkoutPathFromRev(HEAD)`。Staging 模式还先取消暂存，新增文件随后不存在于 HEAD，产生截图错误；Changelist 模式直接 checkout 也没有可恢复的 HEAD 内容。

- 文件选择包含新增项时，额外显示新增文件数量、删除后果及取消/继续按钮。确认前不取消暂存、不写入或删除任何所选文件。取消保留整次选择，继续后仅处理最终选择。
- 新增项使用独立后端命令；已有文件保留恢复 HEAD 的行为。新增暂存项由 Git rm 一起删除磁盘文件和索引记录；未跟踪单文件使用精确 Git clean。覆盖 AM、AD、intent-to-add 和无首次提交仓库。新增文件不会先取消暂存再错误 checkout。
- 后端在仓库写锁内重新检查 HEAD 和真实状态，拒绝已提交/已停止跟踪的既有文件、重命名、未合并冲突、目录、忽略项、损坏 HEAD 和不再匹配的新文件状态。路径按字面处理，拒绝越界、Git 元数据和链接父目录，不递归删除目录。
- 保留未保存草稿、保存/读取/合并编辑和切换仓库保护；成功文件关闭旧编辑器，失败保留。失败后的部分完成结果也刷新 Commit 和 File。
- 未跟踪文件入口和选择器可执行同一流程；双语提示及提交教程同步。原始选择已消失时保持空选择，用户清空后状态刷新不会重新全选，避免意外扩大删除范围。

## 自动验证

证据位于本工作树 `test-results/qa273-rollback/`。

- `rollback_new_files` 最终 7 项真实 Git 回归通过，包含旧 checkout 错误复现、10 组 HEAD/无 HEAD × 新增状态、中文/方括号相似邻居保护、既有文件/索引锁/取消/目录/忽略/重命名/损坏 HEAD/未合并冲突保留；另有 6 项 `revision_snapshot` 回归通过。文件与索引结果均有断言。
- 相关组件首轮 146 项通过；完整前端 294 文件、4417 项通过，4 项既有跳过。独立工作树没有 QA271 的未合并测试，因此不与原目录的总项数混算。最后增加选择消失不全选、用户清空后刷新不重选两项保护，直接相关组件/store/Jobs/双语及Escape 171 项通过。完整前端此前通过，最后选择保护后执行受影响定向回归。
- 类型检查、Vite 生产构建、双语文档检查通过。前端 lint 无错误，mock 中原有 no-useless-spread 警告及 Vite chunk 体积提示保留。Rust 全工作区格式检查、gitx-git 及应用 gitx 的 Clippy（-D warnings）通过。
- Rust 命令已注册并通过真实应用构建导出 TypeScript 绑定，生成差异仅新增命令和请求类型。

## 原生验证与交付

- Windows 专用配置、独立 WebView 数据目录及真实 Git 夹具验收。首轮构建中，从暂存新增 SQL 的右键 Rollback 进入选择器后显示“本次回滚包含 1 个新建文件，回滚会删除这些文件。是否继续？”。点击取消后，磁盘内容、Git 状态和索引 SHA256 均保持；再次进入并继续后，SQL 文件及索引项删除，未选择的 tracked.txt 修改和 new-note.sql 保留。证据为 `native-confirm`、`native-cancelled`、`native-staged-deleted` 的 JSON/截图。
- 补齐冲突保护和选择器刷新保护后的最终构建，从未跟踪 new-note.sql 的入口选择它与 tracked.txt 两项；确认准确显示 1 个新建文件，继续后新文件删除、tracked.txt 恢复 `original\n`，Commit 显示“没有本地变更”，真实 status 为空，HEAD 保持 `223e2ffab4f4c4662a96790aaa7e41775bb567ab`。证据为 `native-final-mixed-confirm`、`native-final-mixed-done` 及 `native-final-assertions.json`。首轮原生覆盖暂存新增项的取消/继续，最终原生覆盖未跟踪与已修改项的混合回滚；各状态组合由真实 Git 回归覆盖。
- 两轮各 7 个记录的进程身份均退出，最终调试端口 9485 关闭；专用 settings 已归档移除。用户 settings SHA256 保持 `9bc9274864a692fa2f25dfbc4fa38292e3b5373cf2d900f95323864b7583eb06`。最终测试 EXE SHA256 为 `97dee8e8d4e4eff55bee6f9f191b42c2db775fbcce4f51db27d0b0580f5f7a7d`。
- 功能提交前再次 fetch 成功，master `6642ef7539856cdcc07410ecfc557afcd9ff6eb2` ff-only 确认无新增；旧交付分支已合并删除。功能已独立提交为 `001032adcfe1853b0d436d5973d41f8351e2a914`，首次 push 连接重置，第二次成功创建远端 `codex/rollback-new-files`；独立 GitHub 引用 API 确认完整 SHA 一致。精确 CI `48006194224` 的 frontend 和 rust 均成功，包含前端完整测试/类型/构建/绑定检查、Rust 工作区测试及应用库测试/构建；E2E echo 占位不计实际验收。交付记录 `d89f96e24b32ad7d8769189f6e5bf91ce06f999f` 也已推送且独立 ls-remote 一致；最终 CI 补记前再次 fetch 及两分支 ff-only 确认无新增。
- 交付后两次 ls-remote、两次补记 fetch 遇 443 超时；重新解析 DNS 后，第三次补记 fetch 及 master/交付分支 ff-only 均成功，独立 ls-remote 再次确认完整 SHA 一致。命令级地址映射不修改持久配置，失败期间只继续本项交付记录与同步重试，未开始下一优化。

本轮新增并解决 QA273。代码、自动测试及上述原生流程已验收，用户安装版未更新，项目原长期 QA 事项继续；不以测试数量表示整体 QA 完成度。
