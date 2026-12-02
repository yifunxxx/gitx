# QA220 分支弹窗键盘与焦点

日期：2026-12-01。主线程执行，用户安装版未更新。

## 来源与复现

开始前读取台账，fetch并ff-only整合master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`及交付 `7a4e8d0b7e89f3b8d871999a0af8ceafc9ab16ec`成功，本次没有新增远端提交。QA009相邻审阅发现BranchesPopup直接响应Escape，关闭时会清空搜索，且动态autofocus没有完整的焦点生命周期。

新增首19项回归在旧版10失败、9对照通过：四类Escape误关闭、正常Escape未消费、打开/关闭焦点、Tab越界、关闭后重现旧菜单、子弹窗返回焦点、卸载恢复。真实Chrome中英/深浅旧版一致确认：点击打开后焦点留在入口，Shift+Tab可到弹窗外按钮，最后一行Tab到body；关闭后焦点落body。关闭带菜单的弹窗后再开会重现旧菜单。

## 修改

- Escape复用`handleDialogEscape`，忽略输入法、legacy keyCode229、已消费和重复按键，正常Escape消费事件并正常取消、清空搜索。
- 每次打开同步记住入口，搜索框挂载完成后聚焦；若中间已经主动转移焦点，则保留新位置。关闭、导航或卸载时释放引用、清理菜单，仅在焦点仍属于该弹窗/菜单或已回body时恢复有效入口。
- 在打开操作表单时先同步恢复入口，让真实DialogHost记住可返回的控件。嵌套右键菜单仍自行消费Escape，只关闭菜单。
- Tab/Shift+Tab在可见、可用控件边界循环，保留中间原生顺序和输入法/已消费事件，补充`aria-modal`。

未添加全局监听器、定时器或持续观察器；状态仅保留当前入口元素，关闭即释放，watch由Vue随组件销毁清理。列表数据、虚拟化、checkout和收藏逻辑保持现有实现。

中英文分支教程补充焦点与键盘操作；同步更正既有说明将所有入口都描述为双击检出的错误：实际弹窗单击检出、Log左侧面板双击检出，已有BranchHierarchy回归核对行为。本项没有新增可配置快捷键动作。

## 验证

- 最终25项新增定向全部通过。另有分支与DialogHost/ContextMenuSurface的13文件226项通过（追加6项之前），覆盖checkout成功/失败、双击去重、收藏和仓库生命周期。
- 真实Chrome158.0.8127.37旧/新×中英×深浅，共64条场景记录、无页面异常；正常Tab、Escape、菜单和新建表单均使用浏览器键盘/鼠标。长按场景的两次keydown分别为可信首次和repeat，首个由控件消费；修前第二次误关、修后保留搜索。composition/229/已消费为合成事件，不称系统IME验收。
- 首次浏览器宿主缺`dismissToast`导出，组件尚未加载即失败；修正测试夹具后64条通过。原日志归档，没有修改产品代码来规避。
- 最初实现用同步watch里的nextTick聚焦，在没有预先排队更新时会早于DOM挂载；定向回归发现后，最终改为搜索元素ref的post watch，25项通过。没有引入延时重试。

证据目录：`E:/IDEAproject/gitx/test-results/qa220-branches-popup-20261201`。`before.log`、`targeted.log`、`targeted-final.log`、`related.log`及`browser-results.json`保留旧新与修正过程。

完整前端261文件3511项通过、4项既有skip；vue-tsc/Vite、定向Oxlint和双语Pages检查通过。首次类型检查指出新增测试三处按钮元素类型不够具体，修正测试泛型后构建及25项定向复验通过；产品代码未因此改变。浏览器追加等待两帧稳定后的64条复验全部通过，初次成功记录亦保留。

Windows debug/no-bundle构建完成后才复制启动，源与隔离程序SHA256均为`a906a4df4f02c9759a828605cec2e3a69650829eba8d681ac07bfd2cc75c936f`，identifier为`app.gitx.qa220branches20261201`。原生实际验证如下：

- 点击顶部main入口自动聚焦搜索；Shift+Tab到最后topic行，Tab返回搜索。
- 输入topic后按q触发系统中文候选；第一次Escape取消候选、保留topic和弹窗；第二次关闭且焦点回原main入口。
- 从该入口按Enter重开，搜索为空且自动聚焦；打开新建分支表单聚焦名称，取消后返回原入口。
- 右键topic菜单中Escape只关闭菜单并返回topic行，再次Escape关闭弹窗并返回main入口。

`native/focus-results.json`为只读CDP观测；所有输入由Windows Computer Use发出，没有注入DOM事件或写入应用状态。`ime-candidate-0.png`、`ime-retained.png`和`new-branch-return.png`保留现场。CDP初次ESM导入未提供default的工具加载错误，改用同包CommonJS入口后只读连接成功，不计产品问题。原生只覆盖上述中文浅色流程，其他语言/主题及长按由浏览器覆盖，不扩大为所有输入法或实体键盘均通过。

关闭测试窗口后7个记录的PID/创建时间身份全部自然退出，9492监听消失；HEAD/refs/index/status/remotes/worktrees/config/文件及个人settings与基线一致，专用settings已归档移除。提交前再次fetch并ff-only整合两分支成功，无新提交。

新增并解决QA220，功能`1f36d3d6294578890c3cbd5b0cd74a0e6bba6b17`已独立提交推送，远端完整SHA一致。精确CI46653233546前端及Rust全部成功：3511前端/4既有skip、类型/生产构建/bindings，Rust工作区及应用lib84项、fmt/clippy/构建均通过；E2E echo占位不计测试。中英文教程站点生产构建与台账549处本地链接核对通过。补记前再次同步两分支成功、无新提交。原10项长期验收和总体七项目标仍在进行，安装版未更新。
