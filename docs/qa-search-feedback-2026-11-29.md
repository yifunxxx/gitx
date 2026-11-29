# QA180 搜索与替换结果反馈

日期：2026-11-29。开始前读取台账，fetch 并整合 master/交付分支；基线 `e290d75f0caa61c4ab5bfeb2f3d39f4e9f44c701` 已包含 master `0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`（0.1.61），无新提交。全程主线程。

## 发现与修改

QA179 原生续验确认两处反馈缺陷：仅选中一个文件时仍显示 `1 files selected` 等复数；替换成功后编辑模板，将成功提示误改成 `Search stopped`，而用户未点停止。实际选择和磁盘写入范围正确。原生旧证据见 `E:/IDEAproject/gitx/test-results/qa179-search-native-20261129` 的 `native-replace-finished.json` / `native-large-template.json`。

原因是 apply 将 `stopped` 同时用于已替换的写入保护，后续预览读取据此覆盖 notice；同一路径又将读取成功后的空 error 覆盖写入失败详情。修复将替换完成与主动停止分开，保持旧结果的替换按钮及文件选择禁用。写入失败与预览读取错误分别保存，翻页、更新预览及读取重试不抹去写入结果；重新搜索时统一重置。

英文选择数、确认、按钮、结果与搜索统计采用实际数量的单复数。匹配数、文件数和扫描数分别格式化，界面与任务队列共用摘要；中文显示含义保持。中英 Pages 补充替换后结果和重试说明，没有新增动作或快捷键。

## 自动验证

证据目录：`E:/IDEAproject/gitx/test-results/qa180-search-feedback-20261129`。

- 新增 9 项真实 ContentSearchDialog 与真实 vue-i18n 消息回归：成功/部分失败/全部失败后的预览、分页、错误重试和重新搜索；主动停止对照；英文 0/1/2 与混合计数、中文对照。旧实现 5 项失败、4 项正常对照通过，见 `before.log`；后端命令通过受控 mock 返回，不声称本组执行了真实文件写入。
- 修后四个相关文件 66 项通过，包含既有替换跨导航/共享写锁/生命周期及翻译键一致性，见 `related.log`。
- 完整前端 232 文件、2849 项通过，4 项既有 skipped，见 `frontend.log`。前端类型/Vite、中英 Pages、相关 oxlint 和 diff 检查通过；Vite 原有大 chunk 提示保留，未当作本项错误。
- 没有 Rust 行为修改；本地不机械重复全部 Rust，Windows 原生构建与本项界面复查另记。

## 原生复查

Windows Tauri debug/no-bundle 构建通过（2分27秒）；独立 identifier `app.gitx.qa180search20261129`、专用 profile 与无 remote 夹具。最终程序 `gitx-qa180.exe` 的 SHA256 为 `4533aa3f2aa9f3c48205a529558511cb7cc268ab880822476e415fcaf693869a`，实际基线为上述提交加本项最终修改。

- 单条搜索显示 `1 match · 1 file · 2 files scanned`、`1 file selected`、`Replace in 1 file…`，见 `native-single-ready.json/.jpg`；空结果为 `0 matches · 0 files · 2 files scanned`。
- 一个文件的 201 处匹配跨两页，确认文字为 `Write changes to 1 file?`。实际写入后显示 `Replaced 1 file. Search again to see updated results.`，选择框及替换按钮禁用；磁盘核验 a.txt 的 201 行为 `new`，b.txt 不变，见 `replace-verification.json`。
- 写入后将模板改为 `after`，当前页预览更新且成功说明保留；翻到第二页的第201行，说明和禁用状态仍保持。见 `native-edit-after-write` / `native-next-page`。
- 重新搜索原词得到零匹配，旧成功说明清除；搜索写入后的 `new` 得到201匹配，选择框/替换按钮重新启用。见 `native-refreshed` / `native-next-search-ready`。
- 本轮先用可访问性 set_value 改值，首次 Escape 未关闭；重新点击搜索框、确认可见焦点后 Escape 关闭成功，见 `native-focus-check` / `native-escape-from-query`。不把第一次输入当作已完成关闭，也不据此认定产品焦点缺陷。部分动作后的 AX 比截图早，分别按实际稳定状态核验。
- 夹具 a.txt 精确恢复 HEAD 后，两文件/HEAD/索引树/Git状态及个人 settings 与基线一致。应用关闭后7个观测进程身份全部自然退出，专用 settings 核对副本后归档移除；旧终端权限现场11个身份保持，未操作其界面。

## 状态与限制

本轮原生覆盖正常写入及结果状态；部分/全部写入失败、预览失败重试与中文组合仍是受控自动回归证据，未冒充原生故障注入。实际主动停止沿用 QA179 原生证据，并由本项自动回归保护。用户安装版未更新。

QA180 验收完成，本轮新增并解决1项；原9项持续事项及整体七项目标继续。提交前再次 fetch、整合 master 与交付分支，无新提交，基线仍为 e290d75。独立推送结果随后补记。

功能提交 `903470ac19d1784d3fc0d4e7eae1abac4c7419ff` 首次推送成功，ls-remote 完整 SHA 一致，无凭据提示。精确 CI `46221515559` 全部成功：前端测试/类型/Vite/bindings，Rust 工作区与应用 lib 测试、fmt/Clippy/编译通过；echo 占位不算 E2E，见 `ci-final.json` / `ci-watch.log`。旧源码三个文件与基线逐字核对、原生稳定状态、现场恢复及420处台账报告链接均通过，20份主要证据的哈希见 `final-verification.json`。补记前再次同步两分支无新提交；该段覆盖此前准备推送状态，记录补记提交不冒充同次功能 CI。
