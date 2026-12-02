# QA219 操作弹窗的 Escape 一致性

日期：2026-12-01。主线程执行，用户安装版未更新。

## 来源与改动

QA218相邻审阅发现，其他操作弹窗也在局部响应 Escape，绕过共享 DialogHost 的输入法、已消费和重复按键保护。真实 DialogHost/弹窗栈的92项旧版回归中，52项误关闭失败、40项正常对照通过，确认14个表单受到不同边界影响。

覆盖改写提交说明、Squash、Reset、Rebase、Merge、交互式 Rebase、提取/丢弃选中文件、更改列表移动、回退文件、停止跟踪、块所属变更列表、冲突列表、创建标签和管理远端。标签原有输入法/229/repeat保护保持，补已消费判断；远端补229/repeat/已消费判断；其余补齐四类边界。

新增无状态 `handleDialogEscape`，合法 Escape 才阻止默认行为和冒泡并调用原关闭函数。重写弹窗通过 `useRewriteDialog.onEscape`复用，其他表单直接绑定。普通取消返回的 null/false、父弹窗保留、写入期间不可关闭、读取期间可取消等现有策略保持；按钮仍直接调用原关闭函数，没有新增监听器、缓存或定时器。

开始前读取台账、fetch并ff-only整合master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`及交付基线 `7ff4e7c1090d629ceb71cae3ec8e144921eb6a49`成功，无新提交。QA218精确CI46643041795前端及Rust全部成功。

## 验证记录

- 新增最终94项，覆盖14表单×四类保护事件、普通 Escape、取消/关闭按钮，8个重写/冲突弹窗的忙碌保护，以及标签/远端真实组件提交中的 Promise失败恢复。
- 初始相关16文件243项通过；补充后的94项定向全部通过。
- vue-tsc、Vite、定向Oxlint及双语Pages引用检查通过。本项无新增用户动作或设置，教程内容不变。
- Windows debug/no-bundle构建通过。最终原生“编辑提交说明”和“管理远端”分别输入草稿，实际 q 产生系统输入法候选，第一次 Escape取消候选保留草稿，第二次正常关闭；没有保存说明或创建远端。
- Chrome 158.0.8127.37旧/新×14表单×中英×深浅×四场景共448条记录全部符合预期、无页面异常。旧224条中208误关闭、16已有保护；新224条均保留弹窗，普通 Escape随后仅关闭当前表单且返回值保持。合成composition/229/已消费边界与可信重复keydown分开记录；长按场景第一下由输入控件消费，保持按下再发第二个可信repeat。
- 浏览器保留普通编辑草稿和文件勾选；search input接受重复Escape的浏览器默认清空语义，不能把这项控件行为误判为弹窗丢失草稿。`browser-results.json`、`browser.log`及56张旧新深浅截图保存最终结果；前三类事件不称原生输入法复现。
- 独立完整前端回归260文件3486项通过、4项既有skip，0失败；日志 `full-test-final.log`。此前并发超时的7项同一默认5000ms限制下全部通过，保留首次记录，不修改超时来掩盖失败。

首次完整回归唯一失败来自新增远端测试误按“Add”文本查找实际上显示“+”的按钮，实际提交尚未触发；修正测试定位后94项全部通过，产品代码未因此改变。浏览器初轮在加载Rebase夹具前超时，重试出现模块请求 `ERR_INSUFFICIENT_RESOURCES`；保留日志，预构建依赖并待其他重负载结束后单独复测，不把失败试运行算作通过或产品故障。

并发构建/浏览器期间第二轮完整回归有7个既有用例超过5000ms，涉及标签、清单、编辑器、Log和Shelf；未放宽测试超时或修改这些产品代码，结束负载后独立重跑。浏览器另修正夹具误聚焦禁用按钮，以及把原生 search input 默认清空误当草稿丢失的断言：仅验证保留弹窗、编辑草稿和文件选择，允许控件处理已忽略的 Escape。初次不匹配查询清空后显示行数改变也不能等同于选择丢失，最终用匹配查询核对选择状态。

证据目录：`E:/IDEAproject/gitx/test-results/qa219-operation-escape-20261201`。`before.log`保留旧52失败/40对照，`targeted.log`与`targeted-final.log`保留修后结果；`full-test-first.log`、`browser-first.log`、`second-browser.log`保留执行问题。

最终原生程序SHA256 `7267ddb27ff673cd2e86c2403a5df084133e4c3af645622f5aa27c374fb1f8ff`，隔离identifier `app.gitx.qa219operations20261201`；`native/reword-*`及`remote-*`为现场截图。`native/process-exit.json`记录7个PID/创建时间身份均自然退出、9491监听消失；`restored.json`核对HEAD/refs/index/status/remotes/worktrees/config/文件及个人settings保持，专用settings归档后移除。

原生仅补上述两个代表表单，其余表单和长按边界由自动/真实浏览器验证；不声称所有输入法、原生写入竞态或实体键盘已覆盖。

原生测试和浏览器服务已退出。提交前及交付补记前再次fetch并ff-only整合两分支成功，无新提交。QA219功能 `597a07d002454132afdf17e9ae53bb35da47383d` 已独立提交推送，远端完整SHA一致；精确CI46647399859前端和Rust全部成功，E2E echo占位不计测试。前端3486项/4既有skip、类型/构建/bindings及Rust工作区/应用lib84项/fmt/clippy全部通过。原10项长期验收和总体目标保持进行中，安装版未更新。
