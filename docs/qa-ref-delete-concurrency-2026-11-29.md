# QA187 删除引用的外部并发保护

日期：2026-11-29。开始前读取台账，fetch并ff-only整合master及交付分支；干净基线`4097f946581b78ac400a3a3e11c7f7ad94c07d92`包含master`0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`。全程主线程，未创建子代理。

后续工作：[分支删除事务内检查](qa-branch-delete-transaction-2026-11-29.md)接续下面保留的最终窗口，使用调用级临时hook校验并保留原Git分支语义；以下为第一阶段交付时的范围，最终状态以统一台账及后续报告为准。

## 复现

QA185/186静态审阅的候选现已确认为真实缺陷。隔离临时仓库通过reference-transaction的committed hook，在备份写入后启动另一Git进程移动来源；随后调用真实GitRunner删除。旧代码的分支、标签两项均失败：删除了新来源，却只备份旧SHA，并返回旧SHA作为成功结果。hook只响应备份引用，避免递归；日志同时打印原SHA、新SHA、实际来源查询结果和备份内容。

证据目录：`E:/IDEAproject/gitx/test-results/qa187-ref-delete-concurrency-20261129`。`before.log`为旧两项失败，`targeted.log`和`final-targeted.log`为扩展期间回归，最终为`verified-targeted.log`。

## 修改及边界

标签的备份创建与删除改为同一`git update-ref --no-deref -z --stdin`事务。备份仍为独立UUID名称、仅创建；删除附带读取到的预期旧SHA。来源变化、锁冲突、备份失败或prepared hook拒绝时，事务不发布任一修改。NUL分隔避免引用名称被当作命令文本解析；带说明标签保留标签对象，符号标签删除不沿目标修改用户分支。实际hook证据确认备份创建与删除出现在同一次prepared/committed事务中，另一个Git进程在prepared阶段修改来源会因锁被拒绝。

分支在备份后再次读取完整refs/heads引用。检测到移动或消失就中止，移动时明确提示刷新后重试。仍用原生`git branch -d/-D`执行删除，保留当前/其他worktree占用、上游合并规则及配置清理。备份成功但删除中止时，该恢复点仍保留。

**QA187仍未关闭。** 分支复查与原Git删除命令之间尚无跨命令锁，外部Git在这个更晚窗口移动来源仍可能造成恢复SHA不一致。本轮完成标签事务保护和分支备份期间的变化拦截，不声称分支删除已经具备原子性。后续必须验证保留上述Git规则的完整方案，不能简单用底层删引用替代原生分支操作。事务证据针对正常Git引用锁机制，不扩大为进程崩溃/断电持久性验收。

## 验证

- 最终`ref_delete_backups`21项及原`m2_branches_sync`9项通过，gitx-git库45项通过。其中新增13项（集成10、库3），旧标签“先备份再删除”时序测试调整为同一事务断言，历史QA186结果保留。
- 保护覆盖：备份后移动/删除分支，标签来源移动/消失及packed来源变化，备份拒绝，预存恢复点与符号目标，prepared阶段外部锁竞争，已有锁与hook拒绝，packed/annotated标签，以及Unicode和引号名称。原当前/其他worktree占用与未合并保护继续通过，新增上游已合并而HEAD未合并的成功删除及配置清理对照。
- `cargo fmt --check`及gitx-git含测试Clippy通过。中英文Pages构建通过：22中/22英、79命令、33设置、318链接、18图片。
- 前端产品及类型契约未修改；本轮不声称重新执行完整前端测试。上一项精确CI `46232408796`及交付记录CI `46232781300`均成功，最终本项CI另核。
- Windows应用编译成功，退出0，用时2分25秒，见`windows-build.log`。提交前再次fetch、ff-only整合两分支无新提交。

本项没有启动原生窗口、没有更新用户安装版。旧终端11个观察身份仍在，个人settings哈希保持`1ce741747aea8fbddeb9542177a5b86028c7854f0b9b20edc3d7b7a8d919a910`，见`identity-verification.json`。没有新增稳定编号，QA187从待核查变为已复现并部分修复；原9项加QA187共10项继续。功能独立提交推送，完整SHA与CI随后补记。

## 交付

功能`d6345cedff37b1956c8462c81d51c4479a53a047`首次推送成功，远端完整SHA一致；精确CI `46233691608`全部成功，前端测试/类型/Vite/bindings以及Rust工作区/应用lib测试、fmt/Clippy/编译通过。echo占位不计真实E2E，Actions运行时弃用提示不影响本次结果。最终状态归档`ci-final.json`。564处报告链接、源码/测试/二进制与日志哈希已核；补记前再次fetch并整合两分支无新提交。QA187保留分支最终窗口，状态仍是部分修复。
