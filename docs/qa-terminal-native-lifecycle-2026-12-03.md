# QA245 原生补验：终端菜单、会话关闭与应用退出

日期：2026-12-03。开始前读取统一台账，普通Git直连fetch成功并ff-only确认已包含master `f66f8935eb186300d4c2617266b311ce29bf6fee`和交付`fff93a80c798b113e492e99fd23f297669a8b939`；提交前再次同步无新增。全程主智能体，命令范围禁用代理，系统代理未改。

本轮补充[QA245响应释放](qa-terminal-response-retention-2026-12-03.md)的原生运行证据，没有新增产品修改或确认缺陷。证据目录为`E:/IDEAproject/gitx/test-results/qa245-native-20261203`。

## 诊断构建更正

前一项构建的测试覆盖配置使用绝对Windows frontendDist，被Tauri解释为URL，首次启动只显示本地目录索引。旧产物SHA256 `90d74b5af6b3fca4b23585f030b680cea5976d1e8887dad86f664bd92ac5b5f0`只证明编译成功，不能作为已运行的产品证据。关闭该窗口后，记录的主进程及6个WebView身份全部退出。

本轮覆盖配置仅指定独立identifier和跳过重复前端构建，沿用仓库原有相对frontendDist；产品配置没有修改。Windows debug/no-bundle重新编译2分58秒成功，最终`gitx-qa245-final.exe`的SHA256为`67f5ebbe5d0be26c9a8d6c85858528edd93b2a831571c9ca590eea605ee5b115`。产品源码与已交付功能`f840dd9eb53d0dc3569c90a02c04aa866d79565b`一致，版本0.1.69。最终原生页面为`http://tauri.localhost/`，实际加载GitX界面。

使用独立identifier `app.gitx.qa245terminal20261203`、WebView profile和无远端fixture。原生输入通过computer-use进行，诊断CDP只读采集状态，不执行界面操作。

## 实际操作与结果

| 场景 | 观察结果及证据 |
| --- | --- |
| 创建与切换 | PowerShell会话1和cmd会话2均显示就绪提示；切到PowerShell后返回cmd，后台输出继续。`two-sessions.json`及对应身份记录。 |
| 输出期间菜单 | 右键菜单正常显示，Escape关闭并返回终端；输出仍继续。操作截图保存在本次会话工具记录。 |
| 运行中关闭 | 外部附加输出客户端最后完成第2399个批次，累计写入41384行，最后批次UTC 14:18:03.626。关闭cmd后只剩PowerShell会话及其conhost，没有界面alert或残留busy；输出客户端退出。`output-before-close.json`、`after-output-close.json`、`after-output-close-identities.json`和`output/`记录。累计写入行数不代表逐行显示验收。 |
| 关闭最后会话 | 切换深色主题并关闭PowerShell后显示空状态指引，复制、粘贴、清空、关闭按钮禁用；只剩主程序及6个WebView，没有Shell或conhost。`empty.json`、`empty-identities.json`。 |
| 从空状态重建 | 新cmd会话3就绪；再创建会话4，两会话均保留且活动项正确，无alert或残留busy。`recreated.json`、`before-exit.json`及身份记录。新会话启动阶段的标签省略号随后正常消失，本轮未测精确启动延迟。 |
| 双会话退出应用 | 通过标题栏关闭按钮退出，原生窗口消失；主程序、6个WebView、两个cmd及各自conhost均退出。`before-exit-identities.json`和`all-exit.json`。 |

Shell下拉框第一次鼠标操作碰到其拥有的WebView弹出窗口，被工具拒绝；重新激活和观察后通过方向键、Enter完成选择，不登记为产品失败。没有通过原生UI输入Shell命令。输出助手由CLI附加至验证过身份的测试cmd，它不是cmd执行的普通子命令；无helper超时或错误结果文件，不扩展为普通Shell命令中断验收。

## 回收、现场与范围

按PID与创建时间去重核对，初始无效构建7个身份、最终测试应用与四个会话累计15个身份、外部输出助手1个身份，共23个均已退出。测试路径/profile没有匹配进程，两个专用调试端口没有监听。本轮没有操作旧`gitx-terminal-flood-068.exe`。

`restoration.json`确认fixture的HEAD、引用、索引树、工作区状态、Git配置及文件哈希与基线一致；个人settings SHA256仍为`9bc9274864a692fa2f25dfbc4fa38292e3b5373cf2d900f95323864b7583eb06`。退出后已归档本轮专用settings并移除原专用文件，用户安装版未更新。

本轮证实实际Tauri/WebView中的菜单、深浅主题、持续输出期间会话切换/关闭、空状态重建和带双会话退出。挂起IPC的对象回收仍以QA245旧新受控对照为证据；未在原生WebView注入挂起IPC或执行GC探针，也未测精确呈现延迟、输入输出同时饱和或长期资源趋势。QA007/008/046等原10项仍按各自边界继续，不把此次验证扩大为整体目标完成。

本轮证据断言、990处QA报告链接、双语文档检查和VitePress构建、diff检查通过，见`verification.json`及`docs-build.log`。本次仅提交报告和台账，不重复运行未变更产品的完整测试；交付结果在统一台账补记。

报告已本地提交`1397c474b5ba73473de8afa260976dfc561f1072`。普通Git直连累计9次push均失败，4次SSL重置、5次443连接超时；第8次后ls-remote确认远端仍为`fff93a80c798b113e492e99fd23f297669a8b939`，第9次再次连接重置。未将本地提交记作远端已交付，网络失败明细保存在`delivery.json`，保留原提交继续重试。

后续恢复轮：默认直连两次fetch分别SSL读取重置及443超时。使用本机已有Git 2.56的命令级curloptResolve，保留原HTTPS域名/证书校验和禁用代理，首次两个DNS返回地址仍失败，后两个地址fetch及ff-only成功；主分支和交付均无新提交。累计第10次push成功，报告1397c47与失败补记442f18c均已交付，独立ls-remote核对完整SHA `442f18c4f0c3ebae2d2ba227b12c882c12b902fa`一致。系统代理、系统DNS、远端URL和Git持久配置未改。上段失败记录保留为历史，不再表示当前交付状态。
