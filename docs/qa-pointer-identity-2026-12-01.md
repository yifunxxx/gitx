# QA222 虚拟行鼠标动作归属

日期：2026-12-01。全程主线程，用户安装版未更新。

## 来源和复现

开始前读取台账，fetch并ff-only整合master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`和交付`8613e4d76d45dfd0db5621511f4d7dc8a5c92c70`成功，无新提交、工作区干净。本项源于目标4/5及QA009续查；QA159已保护键盘焦点，但未保护按下到松开之间或双击序列中的记录身份。

真实Chrome158.0.8127.37、原组件和可信鼠标/触摸输入，在按下后受控更新数据：复用同一个按钮的记录由5变成10005，旧版松开触发10005的click；右键打开10005菜单，触摸同样点击10005，复选框实际勾选10005。第一次点击后换绑，再完成第二次点击，旧版对新记录执行dblclick。普通双击、同key新对象刷新是正常对照；中键浏览器场景没有产生auxclick，不将其算作浏览器已复现缺陷。

真实BranchesPane/BranchesPopup、每场6000引用、旧新×两入口×英文浅色/中文深色×7场共56条记录，确认旧版可能筛选或检出新分支、收藏新分支及打开新菜单。后端动作由测试宿主记录参数，未在浏览器执行实际Git写入。

## 修改

保留原有虚拟行池和复用策略。在行DOM的WeakMap中登记身份token，换绑时更新；按下捕获记录来源，click/auxclick/contextmenu在捕获阶段拒绝过期来源，dblclick需与此前点击保持同一行身份。跨记录的旧多击序列取消，下一次独立点击正常执行。捕获阶段覆盖复选框等停止冒泡的子控件，取消默认行为阻止原生复选框切换。

键盘/辅助激活的detail0点击保持；键盘菜单、窗口失焦、取消手势和从列表外开始的新手势清理相应旧状态。仅保留三个小型身份快照，未保存DOM/仓库对象或新增定时器；新增window pointerdown捕获监听随组件卸载移除。非复用列表保持原行为，既有焦点回退、滚动锚点与分页逻辑保留。

早期尝试只在交互行换绑时替换DOM，真实浏览器证明右键仍按松开位置打开菜单、双击仍可到达新目标，已撤回该实现，保留`remount-attempt.json`。最终实现没有因此增加行重挂载。

## 验证

- 新增24项：最终行为回归在旧版13失败/11对照，其中1个失败为新增监听生命周期断言，不能计作独立产品缺陷。覆盖固定/可变行高、按住刷新、远处滚动、双击、A→B→A、同key、取消/失焦/外部手势、键盘/菜单和卸载。初始尝试的12项DOM替换断言仅保留历史日志，不代表最终修复策略。
- 最终完整263文件3591项通过、4项既有skip；vue-tsc/Vite生产构建及相关Oxlint通过。第一次相关回归两项旧测试只发送detail1 dblclick，已补完整点击序列，最终完整回归通过；不将该测试装配差异记为产品故障。
- 通用列表旧新各10场共20条：左/右/中键、跨身份双击、同key、普通双击、触摸及复选框对照通过。修后过期动作无回调，复选框仍未勾选；正常触摸和勾选保留。实际分支56场通过，末尾窗口始终少于80行；无pageerror，中英文/深浅菜单截图已检查。

证据：`E:/IDEAproject/gitx/test-results/qa222-pointer-identity-20261201`，含`before-behavior.log`、`related.log`、`full-test.log`、`build.log`、`browser-before.json`、`browser-after.json`、`branches-results.json`及原始脚本/截图。

## Windows原生验证与发现

最终0.1.66独立debug构建成功，SHA256 `1f5e37de2ac4df353b994a159fa56fc2afc2b3b94bbd230de9472b939cb63365`，identifier `app.gitx.qa222pointer20261201`。无remote隔离仓库包含6001引用；中文浅色窗口，输入全部由Windows Computer Use执行，CDP只观察状态/事件并保存截图。

侧边单击local/0000正确筛选、右键显示精确目标、Escape回到原行。顶部筛选local/0001后鼠标单击实际检出，磁盘symbolic HEAD确认`refs/heads/local/0001`；再筛选main并单击，恢复`refs/heads/main`。等待状态及焦点恢复正常。

侧边双击没有记作通过：首次尝试未发生检出；第二次只读事件记录证明第一下命中local/0001，随后Log加载状态占行使列表下移，第二下同坐标变为local/0000。QA222取消了后者detail2 click/dblclick，HEAD保持main，取得真实原生跨行保护证据。加载几何位移另登记QA223，后续独立同步修复，不将安全拦截替代正常双击可用性。事件文件`native/cross-row-double.json`，截图`native/after-protected-double.png`。

关闭窗口后7个记录进程身份自然退出、9494无监听；HEAD引用及SHA、refs、索引树、status、worktrees/config及notes.txt与基线一致，个人settings哈希保持，专用settings归档移除。现场记录见`native/focus-results.json`、`process-exit.json`、`restored.json`。

按下期间精确数据刷新/触摸竞态仍为受控真实浏览器证据，不能代替全部原生硬件输入或持续滚动性能测量。提交前再次fetch并ff-only整合两分支成功，无新提交；QA222验收完成待独立提交推送，新增QA223待修，原10项加QA223共11项及总体目标继续。

后续交付确认：功能 `8fda1694c710c3c373e2780b4da0e617a65cee86` 已独立推送，远端完整 SHA 一致；精确 CI46666984803 的前端、Rust 工作区/应用 lib、Clippy 和构建全部成功。E2E 占位不计为实际测试。QA223 后续独立处理反馈引起的布局位移，见 [Log 反馈报告](qa-log-feedback-layout-2026-12-01.md)。
