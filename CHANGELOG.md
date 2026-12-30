# Changelog

本文件按 GitHub 已发布版本整理，中文在前、英文在后。内容来自各版本 GitHub Release 说明，只记录当时实际发布的功能。未发布为 Release 的 tag（例如 `v0.1.13`）不列入。

This file lists published GitHub releases, Chinese first, then English. Entries come from each GitHub Release body and only record what that version actually shipped. Tags without a GitHub Release (for example `v0.1.13`) are omitted.

## 0.2.23

### 中文

- 在提交说明框外按 `Ctrl+K` 或 `Ctrl+Alt+K` 只会打开并聚焦说明框，在框内再次按下才会提交。「提交并推送」只在当前仓库提交成功后打开推送窗口。
- Changelist 模式下未勾选文件时，若变更列表仍在读取、读取失败或在提交前发生变化，会暂停提交并提示核对。
- 文件已暂存删除而磁盘上仍有同名文件时，普通变更列表将其显示为一行并标注「同名文件」，右键菜单和回滚确认也会按这一状态处理。
- 统一差异视图新增修改前和修改后两列文件行号。忽略空白和空行时行号与原文件位置一致，展开视图中无上下文的删除块及其操作按钮位置已校正。
- 按行暂存会核对预览内容，文件或暂存区已变化时不会写入。忽略空白时需先显示全部更改才能操作行或修改块。暂存成功但刷新失败时，可单独刷新而不重复暂存。
- 按行、按块暂存和取消暂存会先锁定 Git 索引，并在完成后一次性更新，避免覆盖其他 Git 进程的并发写入。
- 当前分支或提交变化后，已开启的行注释（Blame）会自动刷新。注释按连续行分组读取和缓存，只绘制可见行，大文件加载更快。

### English

- Outside the commit message field, `Ctrl+K` and `Ctrl+Alt+K` only open and focus the field. Press the shortcut again inside the field to commit. Commit and Push opens the Push dialog only after a successful commit in the current repository.
- In Changelist mode with no files checked, committing is blocked with a prompt to review the files when changelists are still loading, could not be read, or changed before the commit.
- When a file is staged for deletion and a file still exists at the same path, the default changelist shows one row marked File on disk. The context menu and rollback confirmation handle this state accordingly.
- Unified diffs now show two line number columns for the original and updated files. Line numbers match the actual file positions when whitespace and blank lines are ignored, and context-free deletions and their block controls are aligned correctly in expanded views.
- Line staging checks the previewed content and writes nothing if the file or staging area has changed. When whitespace is ignored, show all changes before acting on lines or blocks. If staging succeeds but the refresh fails, you can refresh without staging again.
- Staging and unstaging lines or blocks now lock the Git index and publish the update atomically, so concurrent writes from other Git processes are not overwritten.
- Visible Blame annotations refresh automatically when the current branch or commit changes. Annotations are read and cached in groups of consecutive lines and only visible rows are rendered, which speeds up large files.

## 0.2.22

### 中文

- 在 Changelist 模式下，没有勾选文件但暂存区已有更改时，提交框会标出「已暂存」，按钮显示为「提交暂存内容」，变更统计和文件名补全也按暂存区内容显示。
- 文件暂存删除后又在原路径重新创建时，提交统计会正确计入暂存的删除。
- 仓库已停用 Dependabot 自动依赖更新。

### English

- In Changelist mode, when no files are checked and the index has changes, the commit box shows Staged, the button reads Commit Staged, and the change counts and filename suggestions follow the staged changes.
- When a file is staged for deletion and then recreated at the same path, the commit counts correctly include the staged deletion.
- Automatic Dependabot dependency updates are now disabled for the repository.

## 0.2.21

### 中文

- 行历史在遇到整段重写或缩进调整时，会从父版本中对应的行继续追溯，减少混入无关的提交和改动。
- 将 `tauri` 升至 2.13.1、`tauri-plugin-dialog` 升至 2.9.0、`notify` 升至 9.0.1。
- 构建使用的 Rust 工具链升至 1.97.1。

### English

- When line history reaches a block rewrite or an indentation change, it continues from the matching lines in the parent version, so fewer unrelated commits and changes appear.
- `tauri` is updated to 2.13.1, `tauri-plugin-dialog` to 2.9.0, and `notify` to 9.0.1.
- The Rust toolchain used for builds is updated to 1.97.1.

## 0.2.20

### 中文

- 行历史只显示每个提交中实际改动的内容，离散的改动块保留各自的原始行号，单个空行的改动也会高亮。
- 切回已打开的文件标签时，若仓库和文件没有变化，会直接复用已加载的行注释。
- 窄的提交面板会收紧变更工具栏，为变更列表和提交说明留出更多空间；按钮提示不再遮挡其他工具栏按钮。
- 在浮动和停靠之间切换提交面板后，会释放旧面板占用的内存。
- 本地存储不可用时，应用仍能启动，提交草稿和提交信息历史会在当前会话中保留。
- 从子目录打开仓库时，直接读取仓库根目录对应的提交草稿和提交信息历史。

### English

- Line history shows only what each commit changed. Separate change blocks keep their original line numbers, and a change to a single blank line is highlighted.
- Switching back to an open file tab reuses its loaded annotations when the repository and file have not changed.
- A narrow Commit panel uses a more compact changes toolbar, leaving more room for the changes list and commit message. Tooltips no longer cover other toolbar buttons.
- Switching the Commit panel between floating and docked releases the memory used by the previous panel.
- When local storage is unavailable, the app still starts, and commit drafts and commit message history are kept for the current session.
- Opening a repository from a subfolder loads the commit draft and commit message history for the repository root.

## 0.2.19

### 中文

- 从文件树拖动文件并停在「本地变更」（经典布局为 Commit）上，会打开可放入的变更列表。
- 大文件跳转到尚未解析完的区域后，折叠和展开仍可使用。
- 恢复文件标签时复用有上限的语法前缀，减少切回时的重复解析。
- 关闭文件后会释放该视图的选区和已关闭标签，避免隐藏面板继续保留旧数据。
- 标签溢出时，当前标签和关闭按钮会进入可见区域，并可用左右按钮或滚轮查看。
- 窄的提交面板中，变更与贮藏页签会收紧或换行；提交说明会按工具条、提示和操作区的高度留出可编辑空间。

### English

- Dragging files from the file tree and pausing over Local changes (Commit in the classic layout) reveals the changelists that can receive them.
- Folding stays available after jumping to a part of a large file that has not finished parsing.
- Restoring a file tab reuses a bounded syntax prefix, so switching back repeats less parse work.
- Closing a file releases that view's selection and closed tabs, so a hidden pane no longer keeps old tab data.
- When tabs overflow, the active tab and its close control scroll into view. Left and right buttons and the mouse wheel can reach the rest.
- In a narrow Commit panel, Changes and Stash tabs tighten or wrap. The commit message keeps editable space as toolbars, notices, and actions wrap.

## 0.2.18

### 中文

- 刷新或隐藏行注释后会释放旧标注数据，避免隐藏视图继续持有过期标注。
- 读取行注释时，隐藏、编辑或离开文件会取消对应的 Git 读取。也可以从右下角后台任务列表取消；主动取消会给出短暂提示。
- 从文件树拖到 Commit 工具窗或变更列表标题时，在图标、文字和数量之间移动会保持悬停与放置高亮。

### English

- Refreshing or hiding line annotations releases the previous annotation data, so a hidden view no longer keeps stale Blame results.
- Hiding annotations, editing the file, or leaving it cancels the active Blame Git read. The read can also be cancelled from the Background processes list. A manual cancel shows a brief notice.
- Dragging files onto the Commit tool window or a changelist header keeps the hover and drop highlight while the pointer moves across the icon, label, and count.

## 0.2.17

### 中文

- 文件编辑器可右键行号开启或隐藏逐行 Blame。可调整列、按时间或作者着色，标注栏随窗口宽度收窄；刷新时保留原栏宽。
- 可从行号、Blame 或选区查看该行或选区的历次修改和差异。右键历史查询会保持点击时的范围，返回同一文件标签时会恢复已启用的标注。
- Git 引号路径（含中文、空格与特殊字符）会按原始文件名显示。未跟踪、忽略、空文件或尚无提交时，会说明无法标注的原因。
- 缓存文件标签后会释放旧解析引用，避免隐藏视图继续持有标注数据。
- 将 GitHub Actions 升至 `actions/setup-node` 7、`actions/upload-artifact` 7、`actions/upload-pages-artifact` 5。
- 将 `windows-sys` 升至 0.101.0、`tauri-plugin-opener` 升至 2.7.3、`rustix` 升至 1.1.7。
- 将 `@tauri-apps/api` 升至 2.13.0、`@lucide/vue` 升至 1.95.0、`@codemirror/search` 升至 6.7.3、`tailwind-merge` 升至 3.7.3、`@types/node` 升至 26.6.12。

### English

- File editors can turn line-by-line Blame on or off from the line-number context menu. Columns can be chosen, lines can be colored by time or author, and the annotation gutter narrows with the editor width. Refresh keeps the previous gutter width.
- A line or selection can be traced from line numbers, Blame, or the current selection, with matching diffs. History queries keep the range that was clicked, and returning to the same file tab restores annotations that were already enabled.
- Git-quoted paths, including Chinese names, spaces, and special characters, are shown as the original file names. Untracked, ignored, empty files, or files with no commits explain why annotations are unavailable.
- Caching a file tab releases old parser references so a hidden view no longer keeps annotation data.
- GitHub Actions are updated to `actions/setup-node` 7, `actions/upload-artifact` 7, and `actions/upload-pages-artifact` 5.
- `windows-sys` is updated to 0.101.0, `tauri-plugin-opener` to 2.7.3, and `rustix` to 1.1.7.
- `@tauri-apps/api` is updated to 2.13.0, `@lucide/vue` to 1.95.0, `@codemirror/search` to 6.7.3, `tailwind-merge` to 3.7.3, and `@types/node` to 26.6.12.

## 0.2.16

### 中文

- 将 GitHub Actions 升至 `actions/checkout` 7、`pnpm/action-setup` 6、`actions/configure-pages` 6、`actions/deploy-pages` 5。
- 将 `tracing` 升至 0.1.45、`serde` 升至 1.0.230、`libc` 升至 0.2.192、`url` 升至 2.5.9。
- 将 `@tauri-apps/plugin-dialog` 升至 2.9.0、`@tauri-apps/plugin-opener` 升至 2.7.3。
- 将 `@codemirror/commands` 升至 6.11.2、`@tailwindcss/vite` 升至 4.3.5、`@vitejs/plugin-vue` 升至 6.1.2。

### English

- GitHub Actions are updated to `actions/checkout` 7, `pnpm/action-setup` 6, `actions/configure-pages` 6, and `actions/deploy-pages` 5.
- `tracing` is updated to 0.1.45, `serde` to 1.0.230, `libc` to 0.2.192, and `url` to 2.5.9.
- `@tauri-apps/plugin-dialog` is updated to 2.9.0 and `@tauri-apps/plugin-opener` to 2.7.3.
- `@codemirror/commands` is updated to 6.11.2, `@tailwindcss/vite` to 4.3.5, and `@vitejs/plugin-vue` to 6.1.2.

## 0.2.15

### 中文

- 已跟踪的工作区文本可显示逐行 Blame：短提交号、日期和作者；点击已提交行可在日志中定位对应提交。可忽略空白并刷新。
- 可添加或注册子模块，克隆时可递归检出子模块。
- 可初始化当前仓库的 Git LFS，跟踪或取消跟踪规则，查看状态和文件，并按所选远端下载、检出或上传 HEAD 对象。

### English

- Tracked worktree text can show line-by-line Blame with a short commit, date, and author. Clicking a committed line locates that commit in the log. Whitespace can be ignored, and annotations can be refreshed.
- Submodules can be added or registered, and clones can check them out recursively.
- Git LFS can be initialized for the current repository. Tracking rules can be added or removed, status and files can be inspected, and objects can be fetched, checked out, or uploaded for HEAD on the selected remote.

## 0.2.14

### 中文

- Vue/HTML 里的 `/* */` 和 `/** */` 在 `*/` 处结束，不再把后面整文件标成注释色。
- 搜索栏显示本文件的当前匹配序号和总数，无匹配或正则无效时也有说明。

### English

- In Vue/HTML, `/* */` and `/** */` comments end at `*/` and no longer paint the rest of the file as a comment.
- The search bar shows the current match index and total for this file, and explains when there are no matches or the regex is invalid.

## 0.2.13

### 中文

- 历史平铺提交图用节点两侧弧线标出当前提交，并加粗指向直接父提交的线和父节点。
- 刷新、清空或应用历史筛选时，等待提示会出现在所点按钮上，重复滚动会合并处理。紧凑历史表也会显示提交时间的分钟。
- 文件树和提交变更树中，Ctrl/Command 双击只切换一次选择，双击目录只切换一次展开；双击复选框不再打开差异。已选文件行在指针下保持选中颜色。
- 大目录多选和虚拟树滚动更快；拖拽会拒绝过期或无关的放置数据，拖入变更列表时同一快照只匹配一次路径。

### English

- The flat history graph marks the current commit with arcs beside its node, and thickens the lines and parent nodes that lead to its direct parents.
- Refreshing, clearing, or applying history filters shows waiting on the button you pressed, and repeated scrolling is coalesced. The compact history table also shows the minutes of each commit time.
- In the file tree and commit changes tree, Ctrl- or Command-double-click toggles a selection once, and double-clicking a folder toggles expansion once. Double-clicking a checkbox no longer opens a diff. Selected file rows keep their selected color under the pointer.
- Large-directory multi-select and virtual tree scrolling are faster. Drags reject expired or unrelated drop data, and dropping into a changelist matches paths once per snapshot.

## 0.2.12

### 中文

- 单文件双栏和统一对比会优先对齐含实质内容的行，避免把重复括号或空行配错，把未改动的代码标成整段删除和新增。
- 行内差异改为整词高亮，标识符改名、数字变化等不再只标出后缀或末位。
- 按行暂存和回滚使用同一套行对齐，与对比视图保持一致。

### English

- Side-by-side and unified file comparisons now prefer matching lines that have real content, so repeated braces or blank lines are less likely to make unchanged code look fully deleted and re-added.
- Inline highlights now cover whole words, so identifier renames and number changes are no longer marked only on a suffix or the last digit.
- Line staging and rollback use the same line alignment as the comparison views.

## 0.2.11

### 中文

- 相邻但并不冲突的修改会分别保留为待处理项，不会再显示成已全部解决并允许直接保存。
- 冲突与非冲突更改需分别确认；批量选边只处理冲突，非冲突更改可单独合入，并支持撤销。
- 三栏行内差异改为相对共同祖先按词对齐，避免把对侧改动标到本侧，并修正逗号等分隔符的高亮位置。
- 读取冲突索引失败或预览为空时不能保存，避免把缺失内容当成已解决。

### English

- Adjacent edits that do not actually conflict stay pending separately, instead of appearing fully resolved and allowing an immediate save.
- Conflicting and non-conflicting changes must be confirmed separately. Bulk side choices apply only to conflicts; non-conflicting changes can be applied on their own and undone.
- Inline merge highlights now compare each side with the common ancestor and align on words, so the other side's edits are not marked on this side, and separators such as commas stay in the right place.
- Saving is blocked if the conflict index cannot be read or the preview is empty, so missing content is not treated as resolved.

## 0.2.10

### 中文

- 新建变更列表后不再自动切到该列表。
- 删除变更列表并入目标列表后，若文件的全部代码块已属于同一列表，会恢复为整文件归属。
- 自定义变更列表的名称会显示在差异代码块按钮旁；默认 Changes 不显示名称。
- 按代码块提交变更列表时，复用本次准备阶段已取得的内容和归属，避免重复读取同一文件。

### English

- Creating a new changelist no longer switches to that list automatically.
- After a changelist is deleted and merged into another list, a file whose blocks all belong to the same list returns to whole-file ownership.
- A custom changelist name is shown next to the diff hunk button. The default Changes list does not show a name.
- Committing selected changelist blocks reuses the content and ownership already read while preparing the commit, instead of reading the same file again.

## 0.2.9

### 中文

- Windows 上提交选中的整文件时，未改动的文件会复用已有索引信息，减少重复检查。
- 普通整文件提交在索引干净时复用选择索引，并一次批量读取 HEAD。
- 检测到 Git for Windows 后，直接启动真实 Git，并为钩子补上所需工具路径。

### English

- On Windows, committing selected whole files reuses existing index information for unchanged files instead of checking them again.
- An ordinary whole-file commit reuses a clean selection index and reads HEAD in one batch.
- After Git for Windows is detected, gitx launches the real Git program and adds the tool paths hooks need.

## 0.2.8

### 中文

- 三栏合并按变化对齐，编辑结果时位置更稳定。
- 更新项目因合并或变基暂停后，会恢复原来那次更新所保存的本地修改。
- 同时勾选多份文本冲突时，按选择顺序分别打开标签。
- 三栏合并两侧操作改为镜像排列。
- 双栏差异用色带连接对应的增、删、改区域。

### English

- Three-way merge aligns changes and keeps the result from jumping while you edit.
- After Update Project pauses on a merge or rebase, the local changes saved for that update are restored.
- Selecting multiple text conflicts opens each file in its own tab, in selection order.
- Gutter actions in the three-way merge are mirrored around the result pane.
- Split diffs connect matching added, deleted, and changed regions with bands.

## 0.2.7

### 中文

- macOS 使用独立标题条。
- 本次发版同时提供 macOS 和 Linux 安装包。
- 提交路径减少了多余的 Git 调用。
- Fetch、Pull、Push、更新项目和提交开始后立刻显示进行中状态。
- macOS 安装包为 ad-hoc 签名，未经公证。

### English

- macOS uses a separate title bar.
- This release also provides macOS and Linux install packages.
- The commit path makes fewer extra Git calls.
- Fetch, Pull, Push, Update Project, and Commit show an in-progress state as soon as they start.
- macOS packages are ad-hoc signed and not notarized.

## 0.2.6

### 中文

- 打开 Git 仓库默认进入提交历史：左侧分支与导航，中间提交图，右侧变更文件和详情；右上角布局按钮可切回并记住经典布局。普通文件夹仍使用文件工具。
- 去掉液态玻璃主题和相关配色选项；旧设置会保留明暗、圆角和强调色。
- 主按钮、提交、筛选、导航、列表、输入焦点和菜单统一使用强调色，并按颜色亮度调整文字以保证可读。
- 弹窗、菜单和通知的出现与收起动画统一，并遵循系统“减少动态效果”。
- 设置点“应用”后，成功提示显示在底栏左侧，不再挡住应用和确定按钮。
- 中英文 README 和手册截图已换成当前布局；README 说明了 Tauri 使用系统 WebView、以及 v0.2.5 Windows 安装包体积。未做跨产品启动或内存实测。

### English

- Git repositories open on Commit history: branches and navigation on the left, the commit graph in the center, and changed files plus details on the right. The layout button in the title bar switches back to the classic layout and remembers the choice. Ordinary folders keep the file tools.
- Retires the liquid-glass theme and related palette settings. Existing preferences keep light/dark mode, corner radius, and accent color.
- Primary buttons, Commit, filters, navigation, lists, input focus, and menus follow the accent color, with label contrast adjusted for very light or dark accents.
- Dialogs, menus, and notifications share the same enter and exit motion, and honor the system reduced-motion setting.
- After Settings Apply, the success message appears at the left of the footer instead of covering Apply and OK.
- Chinese and English README and guide screenshots now show the current layout. The README notes that Tauri uses the system WebView and lists the v0.2.5 Windows installer sizes. No cross-product startup or memory benchmark was run.

## 0.2.5

### 中文

- Log「加载更多」改到已加载提交列表末尾，滚到该处才出现；向上滚或追加后离开视野。
- 分支筛选弹层去掉固定高度顶，列表在视口可用高度内展开，搜索与底部「选择…」固定，矮窗不溢出。
- 路径「在树中选择路径」弹层同样加大可用高度：树区域吃满触发按钮下方空间，标题与取消/应用固定，避免只露出两三行并裁切条目。

### English

- Moves Log “Load more” to after the last loaded commit so it only appears when you scroll there, and hides again when you scroll away or after a page append.
- Branch filter popup no longer uses a fixed list height; the list grows within the available viewport under the trigger, with search and “Select…” fixed, without overflowing short windows.
- Path “Select in tree” popup gets the same taller layout: the tree fills the space below the trigger while the title and Cancel/Apply stay put, so entries are no longer clipped to a couple of rows.

## 0.2.4

### 中文

- Commit 内 Stash 检查器对齐 OpenIDEA：选中记录可查看保存的文件树，双击打开相对基线的差异，也可与本地比较。
- 支持「应用选中的变更」只恢复勾选文件并保留该 Stash；列表与文件树分隔条可调整高度。

### English

- Adds an OpenIDEA-style stash inspector inside Commit: select a stash to browse its saved file tree, double-click for baseline diff, or compare with local.
- Supports applying only selected stash changes while keeping the stash; the list/file-tree splitter is resizable.

## 0.2.3

### 中文

- 提交说明支持五类 Git trailer 作者补全：按当前仓库历史按需加载，选择后替换当前行并可单步撤销；切仓与异步结果不会串到旧候选。
- Stash / Shelf 不再作为独立工具窗口重复出现；查找动作与暂存／搁置后的跳转、恢复提示统一进入 Commit 内对应标签。

### English

- Commit messages complete Git trailer authors from the current repository history on demand, replace the current line on selection with single-step undo, and discard stale candidates across repo switches or late async results.
- Removes duplicate Stash / Shelf tool windows; find actions and post-stash/shelf navigation or restore prompts open the matching tab inside Commit.

## 0.2.2

### 中文

- Commit 工具窗口按 OpenIDEA 工作流重组：Changes / Stash / Shelf、嵌入差异预览、目录与暂存分组、窄栏操作与工具栏对齐。
- 新增 HEAD / 暂存 / 本地三方差异：按块暂存与还原、同屏编辑共享草稿、多文件同一标签导航。
- 支持修改更早提交（Amend 目标选择与安全重放）、提交说明历史 / 格式检查 / 路径补全、作者覆盖与内联检查反馈。

### English

- Commit tool window rebuilt around the OpenIDEA workflow: Changes / Stash / Shelf, embedded diff preview, directory and staging grouping, and narrow-panel actions/toolbar alignment.
- Adds HEAD / staged / local three-side diff: block stage and revert, in-place editing with shared drafts, and multi-file navigation in one tab.
- Supports amending earlier commits (target picker with safe replay), commit-message history / formatting checks / path completion, author overrides, and inline check feedback.

## 0.2.1

### 中文

- Log 分支过滤菜单对齐 OpenIDEA：360px 宽、HEAD / 收藏 / Local·Remote 分组与计数、路径边界搜索与命中高亮；菜单固定从触发按钮下方展开。
- Commit 工具栏显示新增 / 修改 / 删除计数（排除 ignored）；窄栏用 + / ~ / −，Commit 为主按钮、Commit and Push 为次级描边。
- 工作台岛状 chrome 与 OpenIDEA 视觉对齐；分支列表导航按分组折叠展开，键盘与定位行为更一致。

### English

- Log branch filter menu matches OpenIDEA: 360px width, HEAD / favorites / Local·Remote groups with counts, path-boundary search and hit highlight; the menu opens anchored below the trigger.
- Commit toolbar shows added / modified / deleted counts (ignored excluded); narrow layout uses + / ~ / −, with Commit as primary and Commit and Push as secondary outline.
- Workbench island chrome aligns with OpenIDEA; branch list navigation groups fold/expand with more consistent keyboard and locate behavior.

## 0.2.0

### 中文

- Log「Changed Files」与 Commit 变更树对齐 OpenIDEA：压缩目录、目录计数、文件名与父路径分离，以及与 Commit 一致的行视觉。
- Update Project 同步时保留已暂存改动：未跟踪文件默认不搬动；暂存区补丁冲突可走解决入口，未确认恢复时不自动删备份。
- Commit 增加 OpenIDEA 风格选项：作者、日期、Signed-off-by、hooks，以及手动 / 提交前检查；空暂存的 Commit All 默认关闭且仅选已跟踪改动。

### English

- Log Changed Files and the Commit changes tree follow OpenIDEA: compact directories, directory counts, separated file name and parent path, and Commit-matching row visuals.
- Update Project keeps staged changes: untracked files stay put by default; staged-patch conflicts offer a resolve path, and auto-backup cleanup waits for confirmed restore.
- Commit gains OpenIDEA-style options: author, date, Signed-off-by, hooks, plus manual / pre-commit checks; Commit All with an empty stage stays off by default and only selects tracked changes.

## 0.1.106

### 中文

- 顶部当前/其他分支行点击改为先打开操作菜单，只有选择检出命令才切换分支；支持右方向键打开菜单，Esc 返回。
- Log 历史筛选对齐 OpenIDEA 风格：支持分支（HEAD/收藏/本地远程）、作者、日期预设与自定义范围、仓库相对路径/文件树多选，以及组合、通配符、排除、范围与最近组合。
- 选中提交可 Cherry-pick；视图选项独立；单项清除更方便。

### English

- Clicking the current or other branch rows in the top bar now opens the actions menu; checkout runs only when you choose that command. Arrow-right opens the menu; Esc returns.
- Log history filters follow OpenIDEA-style workflows: branches (HEAD / favorites / local & remote), authors, date presets and custom ranges, repo-relative paths / multi-select file tree, plus combine, wildcards, exclusions, ranges, and recent combinations.
- Cherry-pick from the selection; view options are separate; clearing individual filters is easier.

## 0.1.105

### 中文

- 合入 OpenIDEA 风格 Git 工作台改造：图标侧栏与可移动工具窗、统一右键菜单与文本编辑菜单、分支同步箭头与 Log 工具栏、Diff 替换高亮、提交区与通知历史、主题强调色等。
- 关闭 gitx 后再次打开，会自动恢复上次打开的项目；若当时开着多个项目，启动后会全部重新打开。
- 若某个项目路径已不存在，会给出提示并跳过，不阻塞启动。

### English

- Merged the OpenIDEA-style Git workbench refresh: icon tool stripe and movable tool windows, unified context/text menus, branch sync arrows and Log toolbar, replacement Diff highlighting, commit panel and notification history, theme accent colors, and related fixes.
- After quitting gitx, the next launch restores the projects that were open last time; if several projects were open, all of them reopen.
- Missing project paths are skipped with a visible notice and do not block startup.

## 0.1.104

### 中文

- 宽图选中提交时，在宽度足够的情况下一并显示相关父线
- 跳转查找提交期间保持输入焦点与工具条布局稳定

### English

- When a selected commit fits, reveal its related parent lanes together on wide graphs
- Keep focus and toolbar layout steady during commit lookup

## 0.1.103

### 中文

- 目录不再是 Git 仓库后，跳过无效的历史导航
- 「较新」分页控件位置保持稳定，并保持键盘可访问

### English

- Skip history navigation after a folder stops being a Git repository
- Newer-page controls stay steady and remain keyboard accessible

## 0.1.102

### 中文

- Git Log 选中父线与弯线交叉时保持在上层可见，悬停命中与颜色与相邻粗线一致

### English

- Selected parent traces stay visible above crossing curves in the Git Log, with hit-testing and colors matching the emphasized stroke

## 0.1.101

### 中文

- Ctrl/Command 取消选择后，键盘操作对准仍可见的主选提交；无选或主选在屏外时回到列表，不滚动抢焦
- 双击打开变更时第二次按下不再错焦，且只切换一次

### English

- After Ctrl/Command deselect, keyboard actions target the remaining visible primary selection; with none or an off-screen primary, focus returns to the list without scrolling
- The second press of a double-click no longer mis-focuses and still switches only once

## 0.1.100

### 中文

- 克隆预检区分认证失败与已验证仓库，并显示「检查中」状态
- 编辑克隆地址时目标路径预览与控件位置保持稳定
- Git Log 选中提交时加粗追踪到直接父提交的连线
- 打开变更加载时标题列不再因进度图标左右跳动

### English

- Clone precheck distinguishes authentication failures from verified repositories and shows a checking state
- Destination preview and controls stay steady while editing the clone URL
- Git Log thickens the path from the selected commit to its direct parents
- Opening Changes no longer shifts commit titles when the progress icon appears

## 0.1.99

### 中文

- Git Log 合并提交在父线隐藏时仍显示空心环，便于辨认
- 日期列改为紧凑本地时间，平铺与树形行对齐可读
- 关闭或切换比较标签时释放过期的文件与预览等待
- 「加载更多」保留键盘焦点，并按减少动效显示等待反馈

### English

- Merge commits keep a hollow ring marker even when parent lines are hidden
- Log dates use compact local time and stay aligned in flat and tree rows
- Closing or switching Compare tabs releases obsolete file and preview waits
- Load More keeps keyboard focus and shows motion-aware loading feedback

## 0.1.98

### 中文

- File 列表里点开文件后再滚动，滚动条不再跳回刚才的文件

### English

- After opening a file in the File list, scrolling no longer jumps back to that file

## 0.1.97

### 中文

- 拖到桌面图标会打开对应文件夹或文件
- 已在运行时也会在当前窗口打开

### English

- Dragging a folder or file onto the desktop icon now opens that folder or file
- If gitx is already running, the path opens in the current window

## 0.1.96

### 中文

- **折叠箭头**：编辑器左侧折叠控件改为细 SVG 箭头，对齐 gutter，折叠/展开状态更清晰，悬停与当前行有反馈，深浅色主题均可读。
- **漏箭头修复**：长 JSON、深层嵌套与复杂代码块在语法树尚未扫完全文时不再丢失可折叠箭头；折叠后显示带行数摘要的占位。

### English

- **Fold markers**: Replaced the editor fold gutter glyphs with thin SVG chevrons that align in the gutter, show clear open/closed states, and give hover/active-line feedback in light and dark themes.
- **Missing folds**: Long JSON, deep nesting, and complex blocks no longer lose fold arrows while the syntax tree is still catching up; folded ranges show a compact line-count placeholder.

## 0.1.95

### 中文

- **原地升级**：交互式覆盖安装不再默认打开旧版卸载向导；检测到已安装时按原地更新处理，保留自定义安装目录（如 `D:\gitx`）。
- **图标**：安装器使用应用图标；升级后刷新桌面快捷方式并通知外壳更新图标缓存，减少仍显示旧 Tauri 默认图标的情况。
- **验证**：增加 NSIS 模板静态检查与 Windows 自定义目录升级 workflow（GHA e2e 已通过）。

### English

- **In-place upgrade**: Interactive overwrite installs no longer default to the old uninstall wizard; existing installs are treated as in-place updates and keep custom install directories (e.g. `D:\gitx`).
- **Icons**: The installer uses the app icon; upgrades refresh the desktop shortcut and notify the shell icon cache so stale Tauri-default icons are less likely to stick.
- **Verification**: Added static NSIS template checks and a Windows custom-directory upgrade workflow (GHA e2e passed).

## 0.1.94

### 中文

- 应用图标更换为 Liquid Glass v3-b（对称 Y 分叉节点），替换原先的 Tauri 默认图标。
- Windows 安装包支持原地覆盖升级：无需先卸载旧版本；安装/升级时若检测到正在运行的 gitx / gitx-helper，会自动结束进程。

### English

- Replaced the default Tauri app icon with the Liquid Glass v3-b mark (symmetrical Y-fork commit nodes).
- Windows installers now upgrade in place without uninstalling first, and automatically close running gitx / gitx-helper processes during install or upgrade.

## 0.1.93

### 中文

- 修复液态玻璃主题下菜单、子菜单等滚动浮层出现多余横向滚动条和底部空白的问题；玻璃背景现在固定在可视区域内，不再随内容滚出。
- 顶部标题栏的单图标按钮静止时只显示图标，鼠标悬浮、键盘聚焦、按下或对应菜单展开时才显示玻璃底色；菜单按钮补充了无障碍展开状态。

### English

- Fixed extra horizontal scrollbars and blank space at the bottom of scrolling menus and submenus in the Liquid Glass theme; the glass background now stays pinned to the visible viewport instead of scrolling away with content.
- Title-bar icon buttons now show only their glyphs at rest and reveal their glass surface on hover, keyboard focus, press, or while their menu is open; the menu button now exposes its expanded state to assistive technologies.

## 0.1.92

### 中文

- 液态玻璃主题（浅色 / 深色 / 随系统）改用源自 LiquidGlass-Vue 的 WebGL 渲染核心，替换原 CSS 材质。
- 按钮、工具栏、工具窗与编辑器标签、菜单、选择框及各业务对话框挂载玻璃层，支持悬浮高光、按压形变与松开回弹。
- 相邻玻璃仅在同一对话框 / 菜单 / 工具栏内融合，避免控件与背后按钮串色。
- 代码、差异、终端和长列表保持稳定阅读层；图形模块延迟加载，卸载后释放 GPU 资源。
- 支持减少动效、减少透明度与强制颜色；缺少 WebGL2 或上下文丢失时自动回退为 CSS 效果。

### English

- Liquid Glass themes (light / dark / system) now use a WebGL rendering core derived from LiquidGlass-Vue, replacing the previous CSS material.
- Buttons, toolbars, tool-window and editor tabs, menus, selects and dialogs mount glass layers with hover highlight, press deformation and release spring-back.
- Adjacent glass only blends within the same dialog / menu / toolbar, preventing color bleed from controls behind overlays.
- Code, diff, terminal and long lists keep a stable reading layer; the graphics module is lazy-loaded and releases GPU resources when unmounted.
- Honors reduced motion, reduced transparency and forced colors; falls back to CSS when WebGL2 is unavailable or the context is lost.

## 0.1.91

### 中文

- 日志：提交上下文菜单按需捕获并复用选区快照，可用性检查不再复制选区。
- 终端：控制输入前合并待发送文本，降低大块输出开销。

### English

- Log: capture and reuse selection snapshots for commit context menus; availability checks no longer copy the selection.
- Terminal: coalesce pending text before control input to cut overhead on large output.

## 0.1.90

### 中文

- 日志：仓库导航变化时释放过期的布局等待，避免串台。

### English

- Log: release obsolete layout waits when repository navigation changes.

## 0.1.89

### 中文

- 提交图：分页仍保留连线时复用已过滤行布局，减少重算闪烁。
- 日志：对已修改的提交双击只切换一次选中状态。

### English

- Commit graph: reuse filtered row layout when pagination still preserves connections.
- Log: toggle selection only once for a modified double-click.

## 0.1.88

### 中文

- 分支弹层：抓取进行中始终显示进度，直到网络请求结束。

### English

- Branches popup: keep showing fetch progress for the whole network request.

## 0.1.87

### 中文

- 抓取：进行中状态与延后反馈按发起仓库隔离，切换仓库后不再串台。

### English

- Fetch: in-progress state and late feedback stay scoped to the repository that started the request.

## 0.1.86

### 中文

- 更新项目：凭证提示绑定当前跟踪远端的 URL，不再误用第一个远端。
- 抓取失败：仅在认证相关错误时提供「输入凭证」恢复入口。

### English

- Update Project: credential prompts bind to the tracked remote’s URL instead of the first remote.
- Fetch failures: offer credential recovery only for authentication-related errors.

## 0.1.85

### 中文

- 更新项目：按当前分支配置的上游远端抓取，正确支持名称含斜杠的远端（如 `team/mirror`），且不受 `fetch.all` 影响。

### English

- Update Project: fetch the branch’s configured upstream remote, including remotes whose names contain slashes (e.g. `team/mirror`), without being driven by `fetch.all`.

## 0.1.84

### 中文

- 文件历史：区分「所有分支」修订标签页。
- 工具栏：更新项目图标逆时针旋转；在减少动态效果时仍显示更新进度。

### English

- File History: distinguish all-branches revision tabs.
- Toolbar: spin the update-project icon counterclockwise; still show update progress when motion is reduced.

## 0.1.83

### 中文

- 文件历史：选择修订时复用已校验行位置；重试修订 diff 与重新加载文件修订时保持键盘焦点/进入状态。

### English

- File History: reuse verified row positions when selecting revisions; preserve keyboard focus when retrying a revision diff and while reloading file revisions.

## 0.1.82

### 中文

- Git 日志：键盘进入历史时保持在可见视口内，避免焦点行滚出可视范围。

### English

- Git Log: keep keyboard focus within the visible history viewport so the focused row does not scroll out of view.

## 0.1.81

### 中文

- Git 日志：折叠连线菜单显示目标提交主题；图跳转后保持选中行；详情读取去重与首父变更合并读取；键盘重试后焦点留在详情区；虚拟行按当前高度居中。
- 拉取/克隆：按上游默认填充分支；拉取中冻结选项并给出反馈；克隆显示实时 Git 阶段进度，并校验浅克隆深度。
- 合并/变基：等待当前分支数据后再启用；区分分支加载与提交进度；交互变基计划编辑器有加载/提交反馈。
- 提交/文件：工具栏仅暂存当前区段选中项，并按字面路径处理；变更文件标签显示完整路径。
- 同步凭据：工作区切换时关闭过期提示；禁用凭据存储时提供仅会话重试；避免重复凭据重试。

### English

- Git Log: connection menus show destination commit subjects; preserve row selection after graph jumps; skip obsolete detail reads and fetch first-parent file changes in one process; keep keyboard focus in details on retry; center virtual rows by current height.
- Pull/Clone: fill branch defaults from the configured upstream; freeze pull options with feedback while running; show live Git phase progress during clone and enforce valid shallow depths.
- Merge/Rebase: wait for current branch data before enabling actions; distinguish branch loading from rewrite progress; show loading and submission feedback in the interactive rebase plan editor.
- Commit/Files: stage only current-section selections and treat selected paths literally; show full paths on changed file and folder labels.
- Sync credentials: dismiss stale prompts on workspace navigation; offer session-only retry when credential storage is disabled; prevent duplicate credential retries from toasts.

## 0.1.80

### 中文

- Git 日志：筛选芯片移除控件提供可访问名称与提示；过长筛选芯片限制在历史窗格内，避免撑破布局。

### English

- Git Log: filter-removal controls expose accessible names and tooltips; long filter chips stay within the history pane instead of overflowing the layout.

## 0.1.79

### 中文

- 比较视图：合并预览标明覆盖文件数，限制 blob 内存并跳过增删侧空内容；打开前校验文件列表，加载/失败状态对辅助技术可见。
- Git 日志：筛选芯片移除时保留焦点与未应用草稿；键盘导航与 Shift 多选更轻量；图跳转保持新焦点行，悬停高亮折叠连线。
- 文件/同步：跨目录移动显示完整两侧路径；更新列表对评分重命名使用重命名配色。
- 货架/贮藏：区分二进制与文本补丁；标明还原失败文件；重开仓库后刷新列表，并区分刷新中/失败与空列表。

### English

- Compare: show how many files the combined preview covers; bound blob memory and skip absent sides of adds/deletes; require the current file list before opening; expose loading and failure to assistive technology.
- Git Log: keep focus and unapplied filter drafts when removing chips; lighter keyboard navigation and Shift selection; preserve newly focused rows on graph jumps; highlight hovered collapsed connections.
- Files/Sync: show both paths for cross-directory moves; use rename colors for scored update statuses.
- Shelf/Stash: distinguish binary patch headers from text; identify files that failed to restore; refresh lists after reopening a repo; distinguish refreshing/failed reads from empty lists.

## 0.1.78

### 中文

- Git 日志：连接菜单区分指针与键盘导航，保留键盘焦点；出边按实际父提交泳道标注。
- 远程管理：首次拉取失败可单独重试，重命名远程后仍可重试；反馈与控件已本地化。
- 比较视图：合并差异过大时给出明确说明，避免空白/难懂的失败表现。

### English

- Git Log: connections menu distinguishes pointer vs keyboard navigation and keeps keyboard focus; outgoing strokes use the actual parent lane.
- Remotes: surface initial fetch failures with a separate retry that remains available after renaming; localize remote-management feedback and controls.
- Compare: explain when combined diffs are oversized instead of failing silently or confusingly.

## 0.1.77

### 中文

- 合并冲突：在结果栏直接手动编辑后即可视为已解决，无需再点「保留手动结果」；支持定位剩余未处理冲突块。

### English

- Merge conflicts: manually editing the result pane now resolves the conflict without a separate “keep manual” confirmation; locate remaining unresolved blocks from the toolbar.

## 0.1.76

### 中文

- Diff / 文件：支持对工作区文件与相对 HEAD 的对比做行内回滚，可直接还原选中变更。

### English

- Diff / File: add inline rollback for working-tree files and HEAD comparisons, so selected changes can be restored in place.

## 0.1.75

### 中文

- 日志：将索引状态绑定到仓库身份，避免切换仓库后显示过期索引信息。
- 提交：回滚新增文件时先确认再删除，并正确处理未跟踪与混合选择。

### English

- Log: bind index status to the repository identity so stale index info is not shown after switching repos.
- Commit: confirm before deleting new files during rollback, including untracked and mixed selections.

## 0.1.74

### 中文

- 日志：释放过期的筛选等待并校正历史状态，避免筛选生命周期卡住。
- 日志：释放过期的详情选择等待，避免切换提交后详情仍被旧请求占用。
- 文件：变更列表删除后正确清除已暂存的新增项状态。

### English

- Log: release obsolete filter waits and correct history state so filter lifetime does not stick.
- Log: release obsolete detail-selection waits so stale requests do not hold the detail pane.
- Files: clear staged addition status after changelist deletion.

## 0.1.73

### 中文

- 日志：引用标签旁为提交主题保留可用宽度，避免标签挤压主题。
- 日志：父提交导航保留筛选与输入草稿，并释放过期的查找等待。
- 日志：窄窗格下长提交详情自动换行，避免横向溢出。

### English

- Log: reserve subject width around reference labels so tags do not crowd the message.
- Log: preserve filter and input drafts during parent navigation, and release obsolete lookup waits.
- Log: wrap long commit details in narrow panes to avoid horizontal overflow.

## 0.1.72

### 中文

- 历史：支持键盘在修订列表中连续导航，并同步修改边界的前后跳转。
- 比较：文件事件绑定到对应比较结果；右键菜单提供明确的文件命令。
- 文件树：连续键盘导航；字面量文件夹展开状态彼此独立。
- 日志：拒绝过期的文件选择与菜单事件；释放失效的剪贴板等待与反馈。
- 日志：图线泳道使用独立悬停标签；折叠超长图线边并提供连接跳转。
- 日志：图连接集中到可导航子菜单；提交详情可跳转到每一个父提交。

### English

- History: continuous keyboard navigation across revisions, with synchronized modified-boundary jumps.
- Compare: bind file events to their comparison results; provide explicit file commands in the context menu.
- File trees: continuous keyboard navigation; keep literal folder expansion states independent.
- Log: reject stale file selection and menu events; release obsolete clipboard waits and feedback.
- Log: identify graph lanes with their own hover labels; collapse long graph edges with connection jumps.
- Log: group graph connections in a navigable submenu; navigate every parent from commit details.

## 0.1.71

### 中文

- 日志：支持键盘全选已加载提交；跳过空历史树分组；延迟选择忽略已移除提交。
- 日志：撤销提交绑定到当前选中修订，避免作用到错误目标。
- 历史：修订浏览器操作固定到同一快照，减少跨修订串扰。
- 历史：限制 blob 预览占用内存，降低长时间浏览后的内存增长。

### English

- Log: select all loaded commits from the keyboard; skip empty history tree groups; ignore removed commits in deferred selection.
- Log: bind undo commit to the selected revision so it does not target the wrong commit.
- History: pin revision browser operations to one snapshot to avoid cross-revision mix-ups.
- History: bound memory retained by blob previews to limit growth during long browsing sessions.

## 0.1.70

### 中文

- 日志：复用进行中的筛选、比较与父提交查询，并显示应用/打开进度；过期查询后仍保持导航与选择。
- 日志：后台刷新与待定查询期间保留选中；虚拟化行仍可键盘进入；隐藏父提交提示更清晰；修订范围图车道有界。
- 文件：同标签页可重试失败读取；先显示磁盘文本再叠加可选 Git 行标记；重复打开复用进行中的 diff 读取。
- 终端：会话结束后释放过期响应等待，避免卡住。

### English

- Log: reuse in-flight filter, compare, and parent-navigation queries with apply/open progress; keep navigation and selection after obsolete queries.
- Log: retain selections during background refresh and pending queries; keep keyboard entry on virtualized rows; clearer hidden-parent hints; bound graph lanes for revision ranges.
- File: retry failed reads in the same tab; show disk text before optional Git line marks; reuse in-flight diff reads across repeated opens.
- Terminal: release stale response waits after session end so the UI does not hang.

## 0.1.69

### 中文

- 日志：支持键盘翻页与上下文菜单导航；右键菜单按提交身份恢复焦点，避免选中错位。
- 编辑器：折叠下方多行注释高亮保持正确；重叠视口复用语法 token，减少重复高亮。
- 编辑器：快速滚动时减少离屏渲染；视口外翻页保持光标列位置。
- 终端：补充滚轮输入到帧呈现的测量与交付记录。

### English

- Log: keyboard paging and context-menu navigation; restore menu focus by commit identity to avoid wrong selection.
- Editor: keep multiline comment highlighting correct below inline folds; reuse syntax tokens across overlapping viewports.
- Editor: cut offscreen work during fast scrolling; preserve cursor column when paging outside the viewport.
- Terminal: document wheel-input-to-frame-presentation measurements and delivery notes.

## 0.1.68

### 中文

- 日志：历史加载/筛选提示不再挤动左侧分支列表，双击检出目标保持稳定。
- 日志：提交行无障碍名称改为标题+短哈希，大量引用时键盘浏览更易识别。
- 编辑器：大选区「查找下一个」先判断是否存在可匹配空隙，避免无效整段读取。
- 编辑器：选词高亮落在同一语法片段内时复用颜色节点，减少大文件视口 DOM。
- Smart：暂存/恢复复用当前工作树标记路径，少启动两次 Git 目录查询。

### English

- Log: loading/filter feedback no longer shifts the branch list, so double-click checkout targets stay steady.
- Log: commit rows expose concise accessible names (title + short hash) instead of dumping every ref.
- Editor: “find next” for large selections skips reading when no matchable gap exists.
- Editor: word highlights nested in one syntax span reuse that span’s color, cutting viewport DOM on large files.
- Smart: stash prepare/restore reuse the worktree marker path, avoiding two extra Git-dir lookups.

## 0.1.67

### 中文

- 分支：整表键盘导航（上下/Home/End/Page、输入即搜、Enter 选中）；弹层焦点与搜索保留。
- 对话框：操作/Worktree 等对话框在已消费的 Escape 下保留草稿，避免误清空。
- 编辑器：超大选区不再自动序列化为搜索种子；首行缩进折叠扫描有界。
- 快捷键：录制未完成时给出提示；移除录制输入后焦点不再丢失。
- 列表：指针手势保持行身份，避免虚拟列表错位点击。

### English

- Branches: full-list keyboard navigation (arrows/Home/End/Page, type-to-search, Enter); popup focus and search preserved.
- Dialogs: operation/worktree dialogs keep drafts when Escape is already consumed, avoiding accidental clears.
- Editor: oversized selections are no longer auto-serialized as search seeds; first-line indent fold scans are bounded.
- Shortcuts: incomplete recorder input shows guidance; focus is kept when recorder inputs are removed.
- Lists: pointer gestures preserve row identity to avoid mis-clicks in virtual lists.

## 0.1.66

### 中文

- 编辑器：代码折叠（行号箭头、当前块/全部折叠展开），快捷键可配置；切标签保留折叠状态，跳转到折叠内自动展开。
- 编辑器：格式化文档（右键/快捷键），JSON 保真重排空白；JS/TS/CSS/HTML/Vue/Markdown/YAML 等走可取消 Worker；一次撤销，保留 BOM 与换行。
- 编辑器：长注释/围栏滚动时高亮上下文不再丢失。
- 性能：文件草稿延迟完整序列化、标签间复用源快照、换行扫描时构建源文本。

### English

- Editor: code folding (gutter arrows, fold/unfold current or all) with configurable shortcuts; folds persist across tabs and auto-expand on jump-into.
- Editor: format document (context menu/shortcut); JSON whitespace-preserving reformat; JS/TS/CSS/HTML/Vue/Markdown/YAML via cancellable workers; one undo, BOM and newlines kept.
- Editor: long-block comment/fence highlight context no longer drops while scrolling.
- Performance: deferred full draft serialization, reused source snapshots across tabs, and source text built during newline scans.

## 0.1.65

### 中文

- 编辑器：编辑类快捷键可配置（行移动/复制/删除、注释、缩进等），并在快捷键面板展示。
- 编辑器：多选区剪贴板与行注释作用于全部选区；切换标签与原生右键菜单时保留选中文本。
- 编辑器：行命令与语法高亮正确处理 BOM；未闭合字符串高亮范围收敛；重命名后刷新高亮；移动行时保留边界选区。
- 性能：段落空白扫描缓存、下一处匹配不再展平整篇文档、长行单词扫描有界。

### English

- Editor: editing shortcuts are configurable (move/copy/delete lines, comment, indent) and shown in the keymap panel.
- Editor: multi-selection clipboard and line comments apply to all selections; selections survive tab switches and native context-menu clicks.
- Editor: line commands and syntax highlighting keep BOM intact; incomplete string highlights are bounded; highlighting refreshes after rename; boundary selections are retained when moving lines.
- Performance: cached paragraph whitespace scans, next-occurrence search without flattening the document, and bounded word scans on long lines.

## 0.1.64

### 中文

- 编辑器：轻量语法/段落高亮（按可见区增量扫描），并同步到差异视图；深浅主题用 CSS 变量。
- 编辑器：补齐惯用快捷键——多光标选词、语言感知行注释、Tab 缩进、上下移动/复制行、删除行。
- 查找：打开查找动作、文件名搜索与内容搜索时，自动复用当前选区或光标处单词作为初始查询。

### English

- Editor: lightweight syntax/paragraph highlighting (incremental over visible ranges), also in diffs; light/dark theme CSS variables.
- Editor: habitual shortcuts — multi-cursor select word, language-aware line comment, Tab indent, move/copy lines, delete line.
- Find: when opening Find Action, file-name search, or content search, seed the query from the current selection or word under the caret.

## 0.1.63

### 中文

- 比较：严格保留请求的左右目标与工作区方向，不再按作者时间重排；工作区可在左侧，交换后方向稳定。
- 修订操作：输入窗标题与提示随界面语言本地化（与分支/标签比较、在修订版浏览仓库）。
- 修订操作：等待引用列表或输入期间绑定源仓库；切换项目或重新打开后不再把旧输入落到新会话。

### English

- Compare: keep the requested left/right targets and worktree direction; do not reorder by author date; worktree can be on the left and stays stable after swap.
- Revision actions: localize prompt titles and hints with the UI language (compare with branch/tag; browse repository at revision).
- Revision actions: bind prompts to their source repository while waiting; after switching projects or reopening, stale input no longer applies to the new session.

## 0.1.62

### 中文

- 搜索：保留替换结果反馈并正确处理单复数；连续 Escape 不再误关仍有草稿的搜索对话框。
- 分支：菜单操作保留所选引用身份；工具栏新建分支标明起点；命名对话框本地化并防止误按键提交。
- 分支/引用：删除前做隔离备份与事务校验；冲突或目标变化时中止；删除后可从通知恢复。
- 历史/比较：修订标题保持清晰当前；重新打开比较时恢复请求的对比目标。

### English

- Search: keep replacement outcome feedback with proper pluralization; repeated Escape no longer closes a search dialog that still has a draft.
- Branches: preserve selected reference identity for menu actions; qualify the toolbar new-branch starting point; localize naming dialogs and block unintended key submission.
- Branches/refs: require isolated backups and transactional validation before delete; abort on conflicts or changed targets; restore deleted branches from notifications.
- History/compare: keep revision titles clear and current; restore requested compare targets when reopening comparisons.

## 0.1.61

### 中文

- 搜索：替换预览按字符上限展开并每页只解析一次模板，分页渲染时释放 progress 锁，避免停止等待卡住。

### English

- Search: bound replacement-preview expansion per character limit, parse the template once per page, and release the progress lock while rendering so stop no longer stalls.

## 0.1.60

### 中文

- 终端：窗口缩放时统一渲染器与 PTY 行列，避免尺寸不一致；相同尺寸跳过重复 resize。
- 终端：补充尺寸与连接层测试；记录原生粘贴、长输入重绘与尺寸验收说明。

### English

- Terminal: keep renderer and PTY columns/rows aligned on resize; skip no-op resize when size is unchanged.
- Terminal: add size/connection tests; document native paste, long-input redraw, and sizing acceptance notes.

## 0.1.59

### 中文

- 文件树：拒绝过期或空的选择目标，避免对已失效行执行操作。

### English

- File tree: reject stale or empty selection targets so actions do not run against obsolete rows.

## 0.1.58

### 中文

- 剪贴板：改用原生文本读写，避免浏览器剪贴板权限弹窗。
- 日志：校验新旧页与后台刷新边界后再追加；复用已聚焦提交详情；隔离分组身份以保持滚动锚点。
- 历史：任务队列跟踪显式读取；跨修订与重命名保留分页状态。
- 终端/编辑器：关闭或过期后释放剪贴板等待；前台子进程可中断；去掉会卡住原生滚动的 CSS drag 区域。
- 文件：保留悬停时机并取消过期拖拽动作；Git 保留仓库目录路径。

### English

- Clipboard: use native text access so the app does not prompt for web clipboard permission.
- Log: validate newer/older and background-refresh page boundaries before appending; reuse focused commit details; isolate fallback group identity so the scroll anchor holds.
- History: the task queue tracks explicit reads; pagination survives revisions and renames.
- Terminal/Editor: release clipboard waiters when views close or become obsolete; interrupt foreground children; remove CSS drag regions that stall native scrolling.
- Files: preserve hover timing and cancel obsolete drag actions; Git keeps repository directory paths.

## 0.1.57

### 中文

- 提交区：勾选多个未跟踪文件后，「添加到版本控制」按勾选批量添加，不再只处理聚焦行。
- 终端：选区与彩色文字在深浅主题下可读；修正反相前景，并为真彩色对比缓存设限。
- 搜索/替换：取消时中断排除目录遍历；保留停止后的结果与焦点；刷新预览时不丢选区；替换进度不再误报草稿警告。
- 编辑器/文件：保留换行、滚动位置与标签编辑态；保存完成后再读 gutter；剪贴板失败可重试；回收失败时不丢未保存草稿。
- 日志/分支：失败查询可恢复并显示加载反馈；定位提交不必等详情；相同分支快照复用；元数据变化时刷新选中详情。
- 任务/终端会话：列表加载失败可重试；保留任务元数据；会话错误按来源隔离；写入失败后停止排队输入。

### English

- Commit: Add to VCS batches checked unversioned files instead of only the focused row.
- Terminal: selections and colored text stay readable across themes; inverse foreground fixed; truecolor contrast caches are bounded.
- Search/Replace: cancel interrupts excluded-directory walks; stopped results and focus are kept; selection survives preview refresh; replacement progress no longer spoofs a draft warning.
- Editor/Files: preserve line endings, scroll, and tab edit state; finish saves before gutter reads; clipboard failures are retryable; failed recycle no longer drops unsaved drafts.
- Log/Branches: recover failed queries with loading feedback; reveal located commits without waiting on details; reuse unchanged branch snapshots; refresh selected details when metadata changes.
- Jobs/Terminal sessions: list load failures are retryable; task metadata is retained; session errors stay scoped; queued input stops after a failed write.

## 0.1.56

### 中文

- 关闭标签时的未保存确认绑定到当前存活的标签实例，避免确认落到已替换或已卸载的视图。
- 共享确认文案改为通用的「未保存的编辑」提示，不再把普通文件误称为合并结果。

### English

- Tab-close unsaved confirmation binds to live tab instances so a confirm cannot act on replaced or disposed views.
- Shared confirmation copy now describes generic unsaved edits instead of calling ordinary files merge results.

## 0.1.55

### 中文

- 文件内查找/替换：输入与动作列对齐，选项收入查找框，窄面板自适应换行。
- 全局搜索/替换对话框重设计：模式切换更清晰，结果区分路径与预览，确认写入更明确。
- 选中文件提交更安全：与按块提交共用索引事务，失败/钩子异常不再误伤未选改动。
- 撤销回到已保存正文时，正确恢复原始换行并清除「未保存」标记。

### English

- In-file Find/Replace: aligned inputs and action columns, options inside the find field, responsive wrap on narrow panels.
- Redesigned global Search/Replace dialog: clearer find/replace modes, path vs preview in results, clearer confirm-before-write.
- Safer selected-file commits: shared index transaction with hunk commits so failures/hook surprises do not clobber unselected edits.
- Undo back to the saved baseline restores original line endings and clears the dirty marker.

## 0.1.54

### 中文

- 选中文件提交更安全：失败时不再复原未选中的工作区改动（私有 index，告别 `commit --only`）。
- 文件内查找/替换：按钮跟随应用圆角 token；展开替换后 Find/Replace 输入与动作列左缘对齐。
- 中英 Pages 首页删除过时的「0.1.47 功能为基线」说明。

### English

- Safer selected-file commits: a failed partial commit no longer restores unselected worktree edits (private indexes instead of `commit --only`).
- In-file Find/Replace: buttons follow the app corner-radius token; Find/Replace inputs and action columns share one left edge when replace is expanded.
- Removed the stale “0.1.47 feature baseline” blurb from bilingual Pages home.

## 0.1.53

### 中文

- 文件内查找/替换再收敛：去掉 File 顶栏悬空的 Find/Replace 标签，改由输入框占位提示承担。
- 展开替换后两行共用固定宽度三槽动作列，垂直对齐；文案改为 Find All / Replace All（中文：查找全部 / 全部替换），避免两个「全部」混淆。
- 查找条更矮、更贴近编辑器 chrome（含 Diff / vs HEAD），细 focus 环，不抢眼。
- 中英 Pages（搜索/设置）已同步。

### English

- Further compact in-file Find/Replace: remove floating Find/Replace labels from the File chrome; placeholders carry the role.
- Expanded replace uses a fixed three-slot action column aligned across rows; buttons read **Find All** / **Replace All** (no ambiguous twin “All”).
- Shorter bar styled to match editor chrome (including Diff / vs HEAD) with a soft focus ring.
- Bilingual Pages guides updated (search / settings).

## 0.1.52

### 中文

- 文件内查找/替换更紧凑：短标签、细 focus、展开替换后输入与按钮/选项对齐。
- Find in Files 分组更清晰，底部取消与主按钮（搜索/替换）分层。
- File 支持顶栏删除、右键「删除…」与 Delete 键；确认后移入回收站；有未保存草稿会二次确认。
- 中英 Pages（文件/搜索/快捷键）已同步。

### English

- Compact in-file Find/Replace: short labels, soft focus ring, aligned fields/actions/options when replace is expanded.
- Find in Files dialog groups query vs scope; Cancel stays secondary with Search/Replace as primary.
- File delete via toolbar trash, context menu **Delete…**, or Delete key; confirms then moves to Recycle Bin; unsaved drafts get a second discard confirm.
- Bilingual Pages guides updated (files / search / shortcuts).

## 0.1.51

### 中文

- 文件内查找改为 IDEA 风格：默认仅查找行，左侧箭头展开替换；查找栏不再盖住 Settings。
- 全局内容搜索默认快捷键改为 `Ctrl+Shift+R`（可在 Keymap 改绑）。
- File 工具窗增加「定位当前文件」；中英 Pages 教程已同步。

### English

- IDEA-style Find in File: find-only by default, expand for replace; the bar no longer covers Settings.
- Find in Files defaults to `Ctrl+Shift+R` (rebindable in Keymap).
- File toolbar Locate current file; bilingual Pages guides updated.

## 0.1.50

### 中文

- 新增可扩展的工作区内容搜索与编辑器内查找/替换。
- File 树目录压缩后仍保留选择；Log 树在切换仓库时正确失效延迟行。
- 打开文件时完整校验并读取文本；原生移动校验保留编辑器草稿。
- 终端 resize 失败后补发待处理尺寸，恢复显示。

### English

- Add scalable workspace content search and in-editor find/replace.
- File tree keeps selection through directory compaction; Log tree invalidates deferred rows when repositories change.
- File open fully validates and reads text; native move validation preserves editor drafts.
- Terminal re-applies pending size after a resize failure so the display recovers.

## 0.1.49

### 中文

- File 树刷新保留未变行与紧凑筛选下的选择；大批量多选与路径准备更快。
- 文件磁盘操作与普通文件保存进入任务队列/状态反馈；键盘操作与可见选择一致。
- Worktree 打开共享等待与防重；普通文件夹刷新与跨项目导航隔离更稳。
- 确认/输入对话框支持键盘审阅长文；后台任务队列可键盘滚动与取消。
- 诊断日志背压限制，避免挂起堆积。

### English

- File tree refresh keeps unchanged rows and selection under compact filtering; large multi-select and path prep are faster.
- Disk file mutations and plain-file saves show in the task queue / status; keyboard actions follow the visible selection.
- Worktree open shares wait/dedupe guards; plain-folder refresh and cross-project navigation stay isolated.
- Confirm/prompt dialogs support keyboard review of long text; the background job queue is keyboard-scrollable with cancel.
- Diagnostic log backpressure limits pending mirrors so hangs do not pile up.

## 0.1.48

### 中文

- Diff 支持按 hunk 暂存 / 撤销 / 放入 Changelist，并带预览校验。
- Shelf 可按所选文件还原，并安全保留未选中改动。
- 后台可取消的自动 Fetch；Pull / Update 更准确报告上游提交；空仓库首次 Pull 后可列出文件。
- 部分提交更安全（保留 index）；任务取消状态保留到原生完成；变更列表刷新与文件树世代读取更稳更快。

### English

- Diff hunk actions: stage / discard / move to Changelist, with preview validation.
- Shelf restore for selected files, safely retaining unselected changes.
- Cancellable background auto-fetch; Pull / Update report upstream commits more accurately; initial pull into an empty repo lists files afterward.
- Safer partial commits (index preserved); cancelling jobs stay until native completion; changelist refresh and file-tree generation reads are more stable and faster.

## 0.1.47

### 中文

- 新增 File 工具窗：懒加载工作区文件树，可直接打开并编辑文本文件（含非 Git 目录）。
- 支持工作区文件操作：新建 / 重命名 / 复制 / 移动，删除走系统回收站。
- 文件树多选与拖放；可拖到 Commit 变更列表；紧凑目录与多仓库根切换更清晰。
- 全工作区文件名跳转（Ctrl/Cmd+P）与内容搜索（Ctrl/Cmd+Shift+F），可取消并定位到匹配行。

### English

- New File tool window: lazy workspace file tree with open/edit for text files (including non-Git folders).
- Workspace file ops: create / rename / copy / move; deletes go to the system Recycle Bin.
- Multi-select and drag-and-drop in the tree; drop into Commit changelists; clearer compact folders and multi-repo roots.
- Workspace filename jump (Ctrl/Cmd+P) and content search (Ctrl/Cmd+Shift+F), cancellable, with jump-to-match.

## 0.1.46

### 中文

- 窗口标题显示当前项目文件夹名（`项目名 — gitx`），任务栏 / Alt-Tab 可区分多个窗口；无仓库时仍为 gitx。
- 已打开项目后再打开另一路径时，询问在本窗口打开还是开新窗口（Welcome 无仓库时仍直接本窗口打开）。

### English

- Window title shows the current project folder name (`Project — gitx`) so taskbar / Alt-Tab can tell windows apart; stays `gitx` when no folder is open.
- Opening another path while a project is already open asks whether to use this window or a new window (Welcome with no repo still opens in place).

## 0.1.45

### 中文

- 日志视图：提交行与延迟计算的图谱布局同步发布，避免图线与列表错位。
- 虚拟列表：快速滚动时不再出现空白行。
- 分支与标签：操作与仓库导航绑定；分支对比与加载状态跟随最新请求；创建标签对话框生命周期与失败重试更稳妥。
- 工作区：初始读取跨面板共享并纳入任务队列；最近项目列表延迟与失败不再拖累主流程。
- Diff / 终端 / 控制台 / 编辑器：隐藏 Diff 标签延迟刷新、浅拷贝快照；粘贴取消过期请求并显示等待态；控制台保留近期输出时减少无谓响应；CodeMirror 样式模块可复用。
- 更新检查：停止后正确注销检查与监听，避免泄漏。

### English

- Log view: commit rows publish together with their deferred graph layout so lines stay aligned with the list.
- Virtual list: no more blank rows during fast scrolling.
- Branches & tags: actions stay bound to the current repository navigation; branch comparison results and loading track the latest request; create-tag dialog lifetime and failed-push retries are more reliable.
- Workspace: initial reads are shared across mounted panels and tracked in the task queue; recent-project latency and failures no longer stall primary flows.
- Diff / terminal / console / editor: defer hidden Diff tab refresh and keep shallow immutable snapshots; cancel stale clipboard pastes with a pending state; avoid reactive churn when retaining recent console output; reuse persistent CodeMirror style modules.
- Update checks: retire checks and listeners when stopped to avoid leaks.

## 0.1.44

### 中文

- 液态玻璃主题按柔光玻璃风格调整：更柔的环境光、磨砂浮层与高光描边。
- 设置 → 外观中去掉主题说明文字。

### English

- Liquid glass theme restyled for soft-glow frost: softer ambient wash, frosted layers, and specular edges.
- Removed the theme description under Settings → Appearance.

## 0.1.43

### 中文

- 提交：按文件夹勾选变更；从右键打开文件/文件夹；文件对话框支持树选择；选中文件提交使用紧凑共用选择器；选中文件提交失败时保留已暂存变更。
- 差异/比较：正确显示文件与目录替换；替换目录旁的文件保留；合并差异进度与失败提示；避免重复读取。
- 工作区：工具栏与主菜单提供最近项目（顶层弹出）；克隆在所选父目录下创建仓库文件夹。
- 任务：任务队列展示用户操作与检出进度。
- 界面：液态玻璃主题重设计；滚动条与搜索更柔和；视口前插入时保持列表锚点。
- 更新：合并更新操作并恢复监听失败。
- 绑定：保留被拒绝 Promise 的错误约定。

### English

- Commit: folder select for changed files; open file/folder from context menus; tree selection in file dialogs; compact shared picker for selected-file commits; preserve staged changes when selected-file commits fail.
- Diff/compare: display file/dir replacements; preserve files beside replacement directories; combined diff progress and failure reporting; prevent duplicate reads.
- Workspace: recent projects in toolbar/main menu (top-level flyout); clone creates a repository folder under the selected parent.
- Jobs: show user operations and checkout progress in the task queue.
- UI: liquid glass theme redesign; soften scrollbars/search; preserve list anchor on insertions before the viewport.
- Updates: coalesce update actions and recover listener failures.
- Bindings: preserve rejected promise error contract.

## 0.1.42

### 中文

- 树模式下跳过隐藏的日志图布局。
- 宽提交图裁剪屏外路径。
- Worktree 清理在预览与导航间有保护。

### English

- Skip hidden log-graph layout in tree mode.
- Cull offscreen paths in wide commit graphs.
- Guard worktree prune across preview and navigation.

## 0.1.41

### 中文

- 变更刷新更少重建路径树；仅分支元数据变化时保留变更树；gitx 元数据变更跳过 diff 重载；恢复 Git 前只捕获子线程；日志图缓存会校验。
- 工作区打开有反馈；加载/导航守卫共用；克隆后保留导航归属；提交面板共享初始化进度。
- 冲突文件对比不读 index stage 0；实况修订对比可刷新并丢弃过期加载。
- 远程管理绑定到仓库会话。
- Escape 在焦点离开后仍可取消克隆；IME/连按 Escape 保留草稿；Enter 仅作用于文本输入提交。
- 日志树按显示的提交顺序导航。
- Windows 终端在输入背压下可正常关闭。

### English

- Changes refresh does less path-tree work; retains change trees when only branch metadata changes; skips diff reloads for gitx metadata; captures only child threads before resuming Git; validates the log graph cache.
- Workspace opening shows feedback; loading/navigation guards are shared; navigation ownership is preserved after clone; commit panel shares init progress.
- Conflicted-file compares avoid reading index stage zero; live revision comparisons refresh and retire stale loads.
- Remotes are bound to the repository session.
- Escape still cancels clone after focus leaves; drafts survive IME and repeated Escape; Enter is scoped to text-input submission.
- Log tree navigation follows displayed commit order.
- Windows terminal shutdown works under input backpressure.

## 0.1.40

### 中文

- Diff 滚动只同步变化的轴，不再挡住用户输入。
- 虚拟列表重叠行保持绑定，并缓存提交检查摘要，滚动更稳。
- 日志分页校验边界时不再整段遍历历史，翻页更快。

### English

- Diff scroll syncs only the axes that changed, without blocking user input.
- Virtual-scroll overlapping rows stay bound, with cached commit-check summaries for steadier scrolling.
- Log page-boundary checks no longer walk the whole history, so paging is faster.

## 0.1.39

### 中文

- 提交与日志视图刷新、虚拟滚动时卡顿减少，滚动更顺畅。

### English

- Less stalling when refreshing or virtual-scrolling the commit and log views.

## 0.1.38

### 中文

- 虚拟列表滚动与原生滚动位置同步，滚动/筛选时行位置更准确。
- 窗口缩放后右键菜单保持可见，不再被错误关掉。
- 合并三栏滚动钳位不再互相回馈，避免滚动抖动。
- Diff 对比使用只读快照，避免在 Diff 中误改内容。
- 保存文件时保留草稿编辑与撤销历史；过期剪贴板操作会被丢弃，避免切文件后误粘贴/误剪切。
- HTTPS 凭据助手密钥保留主机端口，带端口的远程地址认证更可靠。

### English

- Virtual list scroll stays in sync with native scroll position for more accurate row placement while scrolling or filtering.
- Context menus stay visible after window resize instead of being dismissed incorrectly.
- Merge pane scroll clamping no longer feeds back into sibling panes (reduces scroll jitter).
- Diff comparison uses read-only snapshots so Diff cannot accidentally edit content.
- File saves keep draft edits and undo history; stale clipboard ops are discarded after file switches.
- HTTPS credential-helper keys keep the host port so auth works for remotes that include a port.

## 0.1.37

### 中文

- 该版本的 GitHub Release 说明主要描述 Windows 安装包（NSIS / MSI）与未签名提示，没有列出逐项功能。

### English

- The GitHub Release notes for this version mainly describe the Windows installers (NSIS / MSI) and the unsigned-build warning; they do not list individual features.

## 0.1.36

### 中文

修复编辑器 Ctrl+S 无法落盘；补齐右键编辑菜单；Changes 空自定义 Changelist 可删除，「移动到另一 Changelist…」改为文件勾选对话框。
- **保存：** Ctrl+S / 保存 写入工作区文件，成功后清除未保存圆点。
- **编辑器菜单：** 选中文字提供剪切/复制/粘贴；空白处提供保存/撤销/重做/粘贴/全选。
- **Changelist：** 空自定义列表右键可删除（默认 Changes 不可删）；移动文件可选目标列表或新建名称，并预勾选当前选中文件。

### English

Fixes editor Ctrl+S not writing to disk; adds editor context menus; empty custom changelists can be deleted, and Move to Another Changelist… uses a file-checklist dialog.
- **Save:** Ctrl+S / Save writes the worktree file and clears the dirty-tab mark on success.
- **Editor menus:** Selection offers Cut/Copy/Paste; blank area offers Save/Undo/Redo/Paste/Select All.
- **Changelist:** Empty custom lists offer Delete (default Changes cannot); move picks an existing or new list with paths pre-checked.

## 0.1.35–0.1.14、0.1.12–0.1.1

### 中文

- 这些已发布版本的 GitHub Release 说明主要描述 Windows 安装包（NSIS / MSI）与未签名提示，没有列出逐项功能。`v0.1.13` 有 tag，但没有对应的 GitHub Release，故不单列。

### English

- The GitHub Release notes for these published versions mainly describe the Windows installers (NSIS / MSI) and the unsigned-build warning; they do not list individual features. `v0.1.13` is tagged but has no GitHub Release, so it is omitted.

## 0.1.0

### 中文

- 首次公开发布桌面基线（M0–M8）：核心 Git 流程、本地变更、历史/提交图、多根工作树、设置/快捷键/主题，以及当时默认的简体中文。
- 该版本 Release 说明同时描述了 Windows NSIS / MSI 安装包，并提示安装包未签名。

### English

- First public desktop baseline (M0–M8): core Git flows, local changes, history/graph, multi-root worktrees, settings/keymap/themes, and Simplified Chinese as the default then.
- The release notes also describe the Windows NSIS / MSI installers and note that the builds are unsigned.
