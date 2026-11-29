# QA185–187 分支删除与恢复原生补验

日期：2026-11-29。开始前读取台账，fetch并ff-only整合master与交付分支成功；基线`a8607a33fb4cd093320be5e2277fe89dff6b8e5d`包含master`0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`。本轮只补原生验收，没有新增产品修改，全程主线程。基线记录的精确CI `46236571330`成功；产品修复的精确CI证据仍分别属于QA185、QA186和QA187。

## 程序与测试仓库

当前0.1.61源码重新完成前端类型/Vite及Windows debug原生构建。使用独立identifier `app.gitx.qa187native20261129`、settings、WebView profile和无remote仓库，未使用个人仓库。程序SHA256为`95f3b584cdef79105229463e0d587ffdeb9b641e7ccecf97cecdbff41e8a03e5`。

证据目录：`E:/IDEAproject/gitx/test-results/qa187-branch-native-20261129`。包含构建日志、fixture脚本、原生窗口AX/时间记录、每步Git与文件核对及最终身份记录。界面为中文浅色，截图已在操作时查看；保存的交互证据是AX文本及实际引用状态，不将其称为视频或精确延迟测量。

测试main和本地topic指向`80737feb77de9316911a59f9570805ac6e456802`，同名tag topic指向`687724151ce85071fe6e0f1c3ac2cac2b526ca04`。因此可以直接区分分支末端与同名标签，不依靠通知文字推断真实写入。

## 原生结果

| 操作 | 界面及实际Git结果 |
| --- | --- |
| Git面板本地topic右键删除 | 确认框目标正确，状态栏显示正在删除，完成后空闲；本地分支消失，同名标签保持。持久通知显示正确的分支SHA并提供恢复按钮，实际备份SHA与分支一致。 |
| 点击通知恢复 | 恢复期间按钮禁用、队列显示正在恢复；分支恢复到原SHA，原删除通知消失，HEAD仍为main。 |
| 拒绝备份事务 | 测试hook拒绝prepared备份，两入口均未删除blocked、未新增成功备份；顶部入口捕获“删除失败”和hook原因，队列回到空闲。 |
| 顶部分支菜单删除topic | 关闭原菜单后仍保留恢复通知，备份使用新的独立引用，先前恢复点保持。 |
| 恢复时出现同名分支 | CLI在隔离仓库重建topic到另一个SHA；原生恢复提示同名冲突，未覆盖重建分支，原恢复按钮继续可用。移除该测试碰撞引用后从同一通知重试，显示“已恢复 topic”，准确恢复原分支SHA。 |
| 备份提交后来源变化 | 测试hook启动另一Git命令，把concurrent从base移动到main；原生删除提示来源已改变、需要刷新重试。新来源保留，备份仍为原base，HEAD/文件/索引未变。 |
| 失败后后台队列 | 打开队列先显示检查中，随后显示“没有正在运行的进程”；未残留删除或恢复任务。 |

首次备份拒绝及并发场景只捕获了运行中和完成后的状态，两次观察间隔超过短时通知生命周期，不能据此声称“没有错误提示”。后续明确复测并在操作后补一次短间隔观察，取得`backup-popup-result.json`和`concurrent-repeat-result.json`；没有为测试延长产品通知时间。恢复冲突与成功分别见`restore-conflict-result.json`、`restore-retry-result.json`。

并发原生场景覆盖的是备份提交后的来源变化，命中删除前的复查；最后检查至Git事务准备阶段的窗口仍由[QA187事务回归](qa-branch-delete-transaction-2026-11-29.md)证明，不能把本次原生场景说成覆盖所有并发时序。原用户hook转发、packed多阶段、取消清理及Linux兼容也沿用各自自动证据。

## 收尾与边界

每步均核对HEAD/main、索引树、工作区状态、fixture内容和仓库配置。结束时通过带预期SHA的Git命令恢复concurrent，移除本轮已记录的四个备份引用，归档测试hook事件并移除hook；完整refs恢复基线，工作区干净。个人settings的SHA256始终为`1ce741747aea8fbddeb9542177a5b86028c7854f0b9b20edc3d7b7a8d919a910`。

原生窗口正常关闭；记录的9个身份（应用/WebView的7个及退出前捕获的Git/conhost两个临时进程）全部自然退出，没有强制终止。旧终端权限现场的11个身份保持，未操作该权限窗口。专用settings归档后移除，临时`gitx-ref-delete-*`目录为0。收尾记录见`after-exit.json`、`identity-verification.json`和`final-verification.json`。

本轮新增确认缺陷0、产品修改0，补齐QA185/186/187上述原生范围，原9项与七项目标继续；未更新用户安装版。实际WSL、其他平台GUI、持续资源/性能等原有限制不由本次验收关闭。普通Shell子命令原生中断因computer-use技能禁止通过UI执行终端命令仍保留，既有CLI联合验证单独记录。

提交前再次fetch并整合两分支无新提交。文档和证据检查完成后独立提交推送，交付SHA以Git返回和远端核对为准。
