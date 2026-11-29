# QA187 分支删除事务内检查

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

本项只验证正常Git引用锁机制，不声称绕过Git直接改写引用文件、恶意hook、进程崩溃/断电或整个仓库原子快照受到覆盖。没有启动本项原生界面，没有更新用户安装版；前端产品和类型契约未变，沿用上一项对应证据，不声称本轮本地全量前端重跑。旧终端权限现场继续保留，个人设置保持，最终身份/临时文件核对另存`identity-verification.json`。
