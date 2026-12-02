# QA221 分支列表键盘导航

日期：2026-12-01。主线程执行，用户安装版未更新。

## 来源与范围

本项为目标4/6及QA009续查发现的功能改进。开始前读取台账，fetch并ff-only整合master `26028deb0ac2d2ae227b76f29c2678bd6ff712f9`与交付 `447dd7fc4371e1f806a489d9f0648067097cd464`成功，无新远端提交、工作区干净。

BranchesPane和BranchesPopup此前只提供鼠标与原生按钮Tab，无法用方向键导航所有虚拟化引用。真实浏览器旧版ArrowDown仍留在搜索框；End可能保留原按钮焦点，也可能原生滚动后由虚拟行回收逻辑将焦点交给滚动容器，均不会聚焦末尾引用。本项不把缺失功能记作数据损坏。

## 实现

两入口共用`useBranchListKeyboard`：搜索框Down/Up进入首尾结果；列表Up/Down跳过标题及目录，Home/End到完整列表首尾，PageUp/PageDown按实际28px行高与滚动容器高度定位，目录行也计入距离。Shift+F10或ContextMenu键在当前引用旁打开既有菜单，取消后返回该行。

按完整行key区分最近/本地/远程/标签，包含同名引用；引用位置索引随行模型更新缓存，分页用二分查找，DOM查询只遍历虚拟化窗口。移动仅聚焦，Enter继续由现有按钮执行单击动作：侧边面板筛选Log、弹窗检出；方向导航没有Git请求或收藏写入。

目标行挂载后才聚焦，使用请求代次、仓库导航身份、当前滚动容器及活动焦点检查来取消旧请求。筛选、数据移除、用户转焦、导航和卸载后不执行旧聚焦/菜单；控件回收后可从滚动容器继续导航。保留输入法、229、已消费及修饰按键，允许重复导航而不重复打开菜单。没有新增全局监听器或定时器，watch随组件释放。

补中英文分支教程及快捷键速查生成源，说明焦点移动与执行动作的区别。固定上下文按键不注册为全局命令；搜索框Home/End仍保留文本编辑行为。

## 已有验证

- 最终新增56项通过；此前54项加既有分支回归共12文件266项通过，后续最终完整262文件3567项通过、4项既有skip。
- 覆盖两个入口、6000引用首尾/分页、目录分页距离、重复导航、同名引用和recent重复行、两类菜单键、输入法/消费/修饰保护、空结果、数据刷新/删除、虚拟行回收、旧请求失效、收藏按钮隔离。
- 初始44项旧18失败/26对照通过，其中2项是新增测试收藏按钮文案定位不准确，不能计作产品缺陷；定位更正后修复版本通过。该批为新功能回归，不将失败数当作既有缺陷数量。
- 真实Chrome158.0.8127.37旧/新×两入口×中英×深浅16场，各有6000引用。修后搜索进入、首尾、分页、可信重复按键、修饰键、菜单边界/取消、Enter参数及过滤/空结果通过；末尾仍少于80个挂载行，无页面异常。测试宿主记录后端动作参数，未执行实际Git检出。
- 浏览器首轮断言过于严格地要求旧End焦点留在原按钮，实际还有回收后退到滚动容器的合法保护路径；更正为核对不能聚焦目标引用，保留首轮记录。目录分页改进后16场重新完整通过。
- 定向Oxlint、vue-tsc/Vite生产构建、双语Pages检查及生产构建通过。首次构建仅因新增测试的泛型VirtualList实例未显式转换为BranchListHandle而失败，修正测试类型后最终56项和构建通过；不计作产品故障。

证据目录：`E:/IDEAproject/gitx/test-results/qa221-branch-navigation-20261201`，包括`before.log`、`targeted.log`、`targeted-final.log`、`related.log`、`full-test.log`、`browser-results.json`及8张末尾截图。

## Windows原生验证

最终0.1.66专用debug构建成功，程序SHA256为`370d912245903646a0ac535b70af7e98600cbd239f62770938baf785b5246521`，独立identifier为`app.gitx.qa221navigation20261201`。使用无remote的隔离仓库，真实6001引用（2001本地、2000远程跟踪、2000标签），中文浅色窗口。全部输入经Windows Computer Use，CDP仅观察DOM/焦点和保存截图，未调用store或后端动作。

- 侧边搜索Down进入local/0000；End聚焦v1999，scrollTop167980、15挂载行；Home返回首行，PageDown到local/0004、PageUp返回，Shift+F10显示v1999菜单、Escape回到原行。
- 侧边Enter产生精确Log筛选`refs/heads/local/0000`，磁盘symbolic HEAD仍为`refs/heads/main`。
- 顶部弹窗搜索Down、End与菜单/取消通过；末尾scrollTop167671、32挂载行。筛选local/0001后Down/Enter真实检出，出现“正在检出”状态、完成后关闭弹窗并返回顶部入口；磁盘symbolic HEAD确认为`refs/heads/local/0001`。再次键盘打开、筛选main并检出，确认恢复`refs/heads/main`。
- 关闭测试窗口后，7个记录进程身份全部自然退出，9493端口无监听；HEAD引用与SHA、全部refs、索引树、status、worktrees、config及notes.txt均和基线一致。个人settings哈希保持，专用settings已归档并移除。

原生证据在上述目录的`native/focus-results.json`、`popup-end.png`、`popup-menu.png`、`checkout-complete.png`、`restore-complete.png`、`process-exit.json`和`restored.json`。只验收这些有限顺序流程；并发失效/重复键/全部语言主题组合由组件和浏览器回归覆盖，不声称已完成连续滚动延迟或所有原生组合验收。

## 交付

提交前及补记前再次fetch并ff-only整合master和交付分支成功，无新提交。功能提交`20a7774d645ea223edab8436e0cd0e21a9b8ca2b`已独立推送至`codex/checkout-target-safety`，ls-remote完整SHA一致。精确CI `46659786352`前端、Rust工作区/应用lib测试、Clippy及构建全部成功；E2E echo占位不计作端到端测试。结果归档于`ci-final.json`，台账552处本地链接核对有效。

新增并完成QA221功能改进，原10项长期验收及七项目标继续，安装版未更新。
