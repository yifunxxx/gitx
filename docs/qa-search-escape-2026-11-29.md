# QA181 内容搜索长按 Escape 保护

日期：2026-11-29。开始前读取统一台账并 fetch、ff-only 整合 master 与交付分支，干净基线 `ac61a79f82bc11e53e6350a52939e9728a08563d` 包含 master `0bbec8171bfc88d669f5f1e4a4f79a3130a1f26e`，版本0.1.61，无新提交。全程主线程。

## 发现与修改

接续 QA009 的键盘关闭核查，发现 ContentSearchDialog 的 Escape 未检查 repeat，而 FileSearchDialog 和 DialogHost 已有保护。真实弹窗栈确认：首次 Escape 关闭子确认框，焦点恢复到内容搜索，随后重复 Escape 会继续关闭搜索并丢失查询/替换草稿。另一个场景是在替换写入期间按住 Escape：首次关闭被写入保护拒绝，写入结束后重复事件会立即关掉结果窗口。

内容搜索现在只对非重复 Escape 执行关闭，重复 Escape 仍在窗口内消费，不向其他弹层传递。写入保护、输入法/229/已处理事件、正常首次关闭和方向键长按行为保持；文件名搜索无需修改。中英 Pages 已补说明，没有新动作或快捷键设置。

## 验证

证据目录：`E:/IDEAproject/gitx/test-results/qa181-search-escape-20261129`。

- 新增7项真实 FileSearchDialog/ContentSearchDialog、DialogHost 与 ConfirmDialog 联合回归：内容查找/替换和文件名搜索的嵌套关闭、IME/229/已处理 Escape、写入等待结束后的重复事件。旧实现3失败/4正常对照，修后7项通过；相关7文件106项通过，见 `before.log` / `related.log`。后端读取/写入受控 mock，未用本组声称真实磁盘写入。
- Chromium 真实 Vue/Pinia/翻译/弹窗组件前后对照共18条记录。通过连续 keyboard.down('Escape') 产生浏览器键盘事件，捕获第一条 repeat=false、第二条 repeat=true，均 isTrusted=true；随后 keyboard.up，再次正常按键可关闭。它是浏览器输入，不等同于 Windows 物理键盘长按。
- 中英文各覆盖查找、替换、文件名搜索及写入等待。旧版内容查找/替换和写入结束共6场提前关闭，修后全部保留草稿或结果；文件名搜索前后4场均正常。另2场实际点击 Search again 后焦点为搜索框，Escape 正常关闭，未复现 QA180 那次原生输入无效，不能据此为该观察确定根因。
- 浏览器结果与截图见 `browser-results.json`、`before/after-*.png`，无 pageerror。首次脚本 CSS 路径写错、第二次选择器误选 checkbox，均已修正并重跑，错误日志保留，不计产品缺陷。最终浏览器/测试 server 正常退出。

完整前端233文件、2856项通过，4项既有 skipped；类型/Vite、双语 Pages、相关 oxlint 和 diff 检查通过，见 `frontend.log` / `build.log` / `docs.log`。Vite 原有大 chunk 提示保留。没有 Rust 修改，本地不重复整套 Rust 或原生编译；远端 CI 另行核对。

旧终端权限现场11个身份保持，未操作其界面。本项未启动新的原生程序、未更新用户安装版；原生物理长按仍属 QA009 验收范围，不能以浏览器事件覆盖所有输入设备。

提交前再次 fetch、整合两分支成功，无新提交。QA181验收完成，本轮新增并解决1项，回到原9项持续事项，整体七项目标继续。独立提交推送结果随后补记。

功能提交`2585b91768b7d433dd7ebc255257004add0e363d`首次推送成功，远端完整SHA一致。精确CI run `46222679720`全部成功，前端测试/类型/Vite/bindings、Rust工作区及应用lib测试、fmt/Clippy/编译通过；echo占位不计真实E2E。最终状态和逐步结果保存在`ci-final.json`，未下载逐项测试日志，不编造Linux测试数量。补记前再次fetch、整合两分支无新提交；原生及安装版边界保持。
