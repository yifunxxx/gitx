# QA187 分支删除事务内检查

后续原生证据：[0.1.61删除与恢复补验](qa-branch-delete-native-2026-11-29.md)验证普通删除/恢复、备份拒绝与备份后来源变化的错误反馈及实际分支保留。最后检查至事务准备阶段的精确窗口仍由本报告自动回归证明，未声称原生覆盖全部时序；实际WSL及其他平台GUI继续保留。

日期：2026-11-29。续办前读取台账并fetch、ff-only整合master与交付分支，干净基线`a35edc7e2f1df5c4359670f62d4d24c7f1302362`包含master`0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`，全程主线程。前一记录精确CI `46234079384`已成功。

## 剩余问题与证据

[第一阶段](qa-ref-delete-concurrency-2026-11-29.md)已保护标签事务和分支备份后的变化，但分支最后一次读取与原Git删除之间仍能被外部Git移动。此次以真实Git对照确认：先读取旧SHA，再用另一Git命令移动来源，原生`git branch -D`没有预期SHA参数，会直接删除新来源。新增库回归在相同位置调用受保护删除，松散/打包来源变化均被拒绝，已消失来源也不会返回成功。

读取Git 2.34.1官方githooks文档并用独立`probe.py`核对本机行为。prepared回调处于引用事务准备阶段，但files后端的packed与loose流程会多次回调；传入old字段可能是全零，不能当作实际旧SHA。打包引用的第一次事务提交后，后续cleanup准备阶段可能已查不到来源。源码/探针及原始输出保存在`E:/IDEAproject/gitx/test-results/qa187-branch-transaction-20261129`。

## 实现

仍调用原生`git branch -d/-D`，只为该次调用提供独立临时reference-transaction hook。在prepared阶段校验完整引用与已备份SHA，并在转发原用户hook后再次校验；外部变化中止删除。前一阶段备份及提前复查继续保留，未合并、当前/其他worktree占用、上游合并规则和分支配置清理由Git负责。

临时hook记录本次已经验证/提交的阶段，允许Git完成自身packed引用删除后的loose清理；新的不同SHA仍拒绝。Git shell alias通过独立argv接收路径/引用/SHA，不插入动态shell源码；临时目录拥有独立身份，脚本必须可执行才能开始删除。脚本LF写入由gitattributes固定。

原用户hook路径由同一个Git环境解析，原始stdin和阶段逐一转发；恢复本次覆盖前的Git配置，使用户hook内启动的Git仍使用原hooksPath。用户hook拒绝prepared会保留分支，非零committed退出继续遵循Git的忽略规则。仓库hook和config均不改写，临时文件随成功/失败/取消退出清理。WSL路径走既有wslpath翻译，翻译失败中止；本机没有可用于实际验证的WSL发行版，此边界不记原生WSL通过。

## 验证

- Windows新增库4项、集成10项通过；库包含无SHA约束的原生命令对照、松散/packed来源变化拒绝及来源消失。完整gitx-git库49项通过。
- 集成覆盖packed分支、多次hook回调与原生事件逐字一致、自定义含空格/单引号hook路径、中文/单引号分支名、nested cwd、hook内嵌套Git、linked worktree、符号引用目标保持、disabled hooksPath、prepared拒绝、committed非零以及取消回收。
- 同一组原21项删除保护与9项分支同步回归通过，确认既有备份保护、标签事务、分支占用/未合并/上游及配置清理行为。
- 首稿1项把prepared阶段都视为锁住松散引用，得到7通过/1预期失败。实际上预备packed事务可以允许更新松散引用，此时当前实现拒绝删除并保留新引用；用例改为明确验证“更新被锁拒绝并正常删除”或“删除中止且新引用存在”，不是把错误忽略。初稿`final-targeted.log`保留。
- Linux另有不可执行用户hook保持忽略的测试，随精确CI验证；Windows不宣称执行这一Unix限定项。
- 最终定向日志`delivery-targeted.log`、`final-guard-lib.log`；库日志`lib.log`，静态`final-clippy.log`，文档`docs.log`，Windows编译`windows-build.log`。最终状态和交付SHA在结束后补记。

最终本地验证：fmt/含测试Clippy和双语Pages通过，Windows应用编译成功，用时2分51秒。提交前再次fetch并ff-only整合两分支无新提交，11个旧终端身份及个人settings哈希保持；`gitx-ref-delete-*`临时目录数量为0。Linux精确CI与最终交付在推送后核对，QA187暂保留验收收尾状态。

首版`3bc56ece993b6d0c58c9f64d3d41fbd4d8417511`已推送核对。精确CI `46235680399`中Linux新增集成10通过/1失败：Git2.56.1在`core.hooksPath=/dev/null`下解析完整hook子路径时报Not a directory，Windows Git2.34.1未复现；原始日志`ci-rust.log`保留。本次兼容性缺陷归QA187，状态未提前关闭。再次同步两分支后改为先解析hooks目录本身，再附加固定文件名，禁用用户hook不会阻止内部保护；补修验收和CI另核。

兼容性补修在Windows的10项新集成/21项删除/9项分支与4项库回归、fmt/含测试Clippy通过，见`compatibility-targeted.log`、`compatibility-lib.log`、`compatibility-clippy.log`。提交前再次同步无新提交，补修独立提交推送，最终Windows构建及Linux CI随后核对；没有把首版Windows程序当作补修后的程序。

## 最终交付与结论

兼容补修`8f691dbe32cc6e10125306633a1004123a6b87c3`首次推送成功，ls-remote完整SHA一致。最终Windows构建退出0，用时2分13秒，程序哈希`b736a4ed210d1ab08a5b40eb099e1c836104b1d11f11428f00aa8571dddbee02`，见`compatibility-windows-build.log`及`final-verification.json`。

精确CI `46236170232`全部成功，Linux新集成11项全部通过（包含之前失败的disabled hooksPath及Unix不可执行hook对照）、gitx-git库48项通过；工作区、应用lib测试、fmt/Clippy/编译，以及前端测试/类型/Vite/bindings通过。Windows库49项与Linux48项是平台限定测试差异，不合并冒称统一数量；echo占位不计真实E2E。`ci-final.json`和`ci-final-rust.log`保存精确结果。567处报告链接、源码/测试/程序/日志哈希已核，补记前再次同步两分支无新提交。

QA187在本报告的正常Git并发更新范围关闭，第一阶段的分支最终窗口已有后续保护与验证。原生交互、实际WSL发行版及其他平台仍归QA010整体验收，不声称所有平台均已运行。总体七项目标继续；本轮无新增编号、关闭1项，回到原9项已知未关闭事项。

本项只验证正常Git引用锁机制，不声称绕过Git直接改写引用文件、恶意hook、进程崩溃/断电或整个仓库原子快照受到覆盖。没有启动本项原生界面，没有更新用户安装版；前端产品和类型契约未变，沿用上一项对应证据，不声称本轮本地全量前端重跑。旧终端权限现场继续保留，个人设置保持，最终身份/临时文件核对另存`identity-verification.json`。
