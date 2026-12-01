# QA218 Worktree 表单的 Escape 边界

日期：2026-12-01。主线程执行，用户安装版未更新。

## 问题与修复

创建 Worktree 和打开 Ref 两个表单在局部直接处理 Escape，绕过共享 DialogHost 对输入法组合、兼容 keyCode 229、已被消费和重复按键的判断。受控事件会关闭仍有草稿的表单；真实 Chrome 中，写入等待期间按下 Escape，写入失败恢复后仍按住同一按键，也会误关表单。

两个表单现在先检查这些事件标记，仅对新的、未被消费的普通 Escape 执行关闭。合法 Escape 仍会阻止继续冒泡，因此写入期间的关闭保护和多层弹窗隔离保持。没有增加全局监听器、定时器或后台任务，取消按钮行为保持。

开始前及恢复工作后均 fetch 并 ff-only 整合两分支成功，无遗漏更新：master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`，交付基线 `cde1b2bac43db61bb8a2a0121f07c3fe40de3a60`，产品版本 0.1.66。

## 验证

| 范围 | 结果和边界 |
| --- | --- |
| 新增回归 | 真实 DialogHost、弹窗栈和两表单共14项；旧版8失败、6正常对照通过。覆盖四类忽略事件、正常 Escape、写入中保护/失败恢复和取消按钮。后端由受控 Promise 提供。 |
| 相关与完整前端 | 相关5文件55项通过；完整259文件3392项通过、4项既有 skip，无异步异常。 |
| 构建和静态检查 | vue-tsc、Vite、定向 Oxlint、Windows debug/no-bundle 构建通过；双语 Pages 引用检查22+22页面、91命令、33设置、366链接、18图片通过。本项没有新增用户动作或设置。 |
| 浏览器旧新对照 | Chrome 158.0.8127.37，旧/新×两表单×中英×深浅×四场景共64条记录符合预期，无页面异常。composition/229/prevented为合成边界；重复按键使用浏览器可信 keydown，写入失败前后保持 Escape 按下，旧版关闭、新版保留，松开后正常 Escape 可关闭。 |
| 最终 Windows 界面 | 两表单均输入分支草稿，实际按 q 出现系统输入法临时候选；第一次 Escape 取消候选、保留表单和草稿，第二次 Escape 正常关闭并返回入口焦点。该场只验证修后原生行为，未用旧原生构建复现输入法缺陷。 |

没有提交创建请求，没有创建工作树或访问外部测试服务。两个隔离 fixture 的 HEAD、refs、索引、状态、remotes、worktree 清单、Git 配置和文件哈希保持；个人 settings SHA256 保持。最终测试窗口通过 Alt+F4 正常退出，记录的7个 PID/创建时间身份均不存在，9490监听消失，专用 settings 归档后移除。

## 证据与执行限制

证据根目录：`E:/IDEAproject/gitx/test-results/qa218-worktree-escape-20261201`。

- `before.log`、`targeted.log`、`full-test.log`、`build.log`、`native-build.log`：旧版失败与修后验证。
- `browser-check.mjs`、`harness.html`、`browser-results.json`及16张旧新截图：真实组件和事件记录。
- `native-final/create-composing-*.png`、`create-retained.png`、`create-closed.png`及对应 `ref-*`：最终原生系统输入法和关闭结果。
- `native-final/target.json`：最终程序 SHA256 `dc9c1c8a6647513466af284deed4288f37a90fdd5d750c366df528e0231e4783`，专用 identifier `app.gitx.qa218worktree20261201`。
- `native-final/process-exit.json`、两个阶段的 `restored.json`、`settings-cleanup.json`：退出、fixture与设置核对。

首次准备原生测试时，构建尚未结束，误复制了上一项 QA217 程序（SHA256 `47a8908afdc15201f2c76ffc9ff61a46dd90c17d0aced139506cc947c246fe70`）。在表单测试前通过哈希发现，已正常关闭并排除。`native/target.json`保留最初未核实的标签并明确更正真实 identifier/排除原因；该场不计 QA218 修后证据，其 fixture 及专用设置也已核对收尾。

本项不覆盖所有输入法、实体键盘或原生写入失败时的长按时序。浏览器的写入由受控后端提供，不称真实远端故障已复现。当前 Windows 工具不能提供可控持续滚轮，本轮没有再以分步滚动重复替代 QA008/193 的持续性能缺口。

新增并解决 QA218，原10项长期验收及总体目标继续。提交前再次同步两分支成功，无新提交；功能 `7ff4e7c1090d629ceb71cae3ec8e144921eb6a49` 已独立推送且远端完整 SHA 一致。精确 CI 46643041795 前端及 Rust 全部成功，E2E echo 占位不计测试。随后相邻弹窗审阅新登记 QA219，另项处理。
