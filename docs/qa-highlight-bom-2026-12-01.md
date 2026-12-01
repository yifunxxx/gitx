# QA207：BOM 与语法关键字边界

2026-12-01，全程主线程。开始前读取台账，再次fetch并整合master/交付分支成功，干净基线76327a39d777d28295df01e33ba57badc4382f9a包含master c2ea1e6，无新提交。

## 发现与修复

QA193原生组合检查发现带UTF-8 BOM的TypeScript文件首行const显示普通正文色，后续相同语句正常。词法扫描器将所有U+4E00及以上字符视为标识符字符，U+FEFF也被包含，因此BOM与const连读为同一标识符，关键字不匹配。行内FEFF也会造成相邻词被合并。

修复仅将FEFF排除出标识符起始/续接分类；扫描仍使用原文位置，保留文件内容、BOM、字符串/注释中的FEFF、既有中文标识符及选区/撤销。没有删除文件字节、重写正文或引入新依赖。它是配色缺陷，不是保存数据损坏。

## 回归与原生验证

新增16项：九种代码语言首关键字及无BOM对照、行内分隔、字符串/行注释/块注释/延续块注释内容、中文变量和函数，以及真实EditorView插入BOM后的装饰范围、正文、选区和撤销。旧实现11失败/5对照通过；修后相关12文件144项通过，相关Oxlint通过。

完整249文件3178项前端通过/4既有skip、类型检查、Vite构建和双语文档检查通过。Windows debug/no-bundle构建成功，程序SHA256 c7a232f07ac9b7a00c83cb7990240f98cb13a87868b2173ec5f6bf7be5bb8d23。

修后原生打开与[QA193修前组合](qa-editor-combined-native-2026-12-01.md)相同内容的BOM TypeScript文件：首行及后续两行const均为关键字颜色rgb(175,29,120)，装饰文本均不含BOM；正文51字符/4行和开头BOM保持。界面操作使用Computer Use，CDP仅只读核对正文/装饰。未另做全部语言/主题的原生矩阵，不用共享扫描器回归代替各平台界面证据。

正常关闭后7个PID与创建时间身份全部退出，9478无监听；首次即时检查保留退出中记录，未强制终止。fixture HEAD/refs/index/status/remotes/config、文件及个人settings哈希保持，专用settings已归档移除。安装版未更新。提交前再次同步两分支并记录交付结果。

证据目录：`E:/IDEAproject/gitx/test-results/qa207-highlight-bom-20261201`，含旧源码、before/targeted/frontend/build/lint/docs/native-build日志、native-fixed、target/source-hash、process-exit/restored及脚本。

交付完成：功能50b79a1723568d0d670cd8c8a5e9930a635cd287已推送且远端完整SHA一致，精确CI46585776768前端和Rust全部成功；前端类型/3178测试/Vite/bindings、Rust工作区和应用lib测试、fmt/Clippy/构建通过，E2E占位不计测试。delivery/ci-result/ci日志已归档。最后补记的同步实际取得master b2208e7（0.1.65，仅版本元数据），首次ff-only因记录提交分叉而中止；后续显式合并与验证见台账，纠正先前“无新提交”的错误记录。此项关闭后回到10项已知未关闭事项，整体目标继续。

0.1.65整合补验：五个版本文件无冲突合并，前端类型/Vite、cargo check --locked及版本一致性通过；产品源码/依赖与50b79a1一致，主分支b2208e7精确CI46586243981全部成功。合并SHA只比该master多验收文档，使用skip ci，未重跑0.1.65原生程序，原验证范围保持清楚。
