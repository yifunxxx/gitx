# QA201：备份保护测试的尾空白误报

日期：2026-12-01，全程主线程。开始前读取台账、fetch并ff-only整合master与交付分支；基线`1bf7f6ec79af3dc396fbbd3c88b3df865869d30c`包含master `c2ea1e6012348c09977c68541ed8e190cf43d0ef`，无新增远端提交。

## 来源与根因

QA200精确CI `46571747289`前端通过，Rust的`branch_deletion_preserves_existing_restore_points`报旧恢复点不在新快照中。该集成目标20项通过、1项失败，原始日志已保存，没有靠直接重跑跳过。

测试用`%(refname) %(objectname) %(symref)`记录引用，而公共Git辅助函数对整个输出执行`trim_end()`。普通引用的symref字段为空，只有最后一行的尾空格被清理。新增UUID备份偶尔排在原最后一个引用之后，使该旧引用从无尾空格变为有尾空格，精确字符串比较误报覆盖。真实Git受控对照确认对象SHA保持、原比较失败；不是产品恢复点覆盖证据。

快照改为以NUL分隔并终止三个字段，空symref也有明确终止符，不再受整段尾空白清理或排序位置影响。保留引用名、完整对象SHA、符号目标的严格比较以及数量检查。只改测试，不改产品的UUID命名、create-only引用写入或删除保护。

## 验证

新增两项真实Git回归：新增引用分别排在原项之前和之后时原条目保持；同名引用换对象、普通转符号引用、同对象的符号目标改变均必须被识别。旧快照格式1项失败/1项对照通过，修后完整`ref_delete_backups` 23项通过，包括原有分支/标签、符号引用、备份失败保留和并发修改保护。`cargo fmt --check`及该测试目标Clippy均通过。

独立真实Git诊断`diagnosis.json`保留before/after原始文本、固定格式对照和对象SHA。此次只修改Rust测试，未重复本地前端构建或原生界面；QA200前端证据继续有效，新提交将重新执行完整Linux CI以验证组合结果。未启动原生程序、未更改用户安装版。

## 交付与限制

证据目录：`E:/IDEAproject/gitx/test-results/qa201-ref-backup-assertion-20261201`。包含原测试、旧失败日志、修后完整集成日志、格式/Clippy、真实Git诊断及交付记录。提交前再次fetch整合两分支，独立提交推送并核对完整SHA，精确CI结果后续补记。

本项解决一个测试误报，不关闭历史QA023/032偶发问题，也不扩大为所有数据保护场景完成。原9项及QA193其余验收共10项、整体七项目标继续。

独立提交`5cc9d8939a4ca3771ea93a1e9687a3740de00abd`已推送，ls-remote完整SHA一致。精确CI `46572852056`全部成功：前端及Rust工作区/应用lib测试、fmt、Clippy和构建通过，补齐QA200后续组合结果；占位echo不计作E2E。证据为ci-passed.json与delivery.json。
