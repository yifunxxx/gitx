# Workspace & navigation

## Repository layout

Git repositories open on **Commit history** by default. Click a branch on the left to filter history or double-click to check it out. Select a commit in the graph to inspect its files and details on the right. Double-click a changed file to open a diff and select **Commit history** to return. The top toolbar offers Fetch, Pull, Push, New branch, Merge, Stash and Remotes. Hover over an icon in narrower windows to see its name.

Choose **Local changes** or the uncommitted count above the graph to review and commit files. Click a change to preview it. Use **Files** for regular editing. Terminal, Console, Update Info and Notifications are at the bottom left. Drag the navigation divider to resize it or double-click to reset.

In a repository, the layout button immediately left of the theme button switches to **Classic layout**. The app remembers the selection and preserves the classic docking preferences. Ordinary folders retain the file tools.

## Classic layout

![The main workspace with Commit, Diff, and Log](/screenshots/commit-diff-en.jpg)

| Area | Purpose |
| --- | --- |
| Top toolbar | Click the project name to open or switch local projects. The branch dropdown contains branch and sync commands. The other shortcuts are theme, Find Action, and Settings. |
| Tool stripes | Open Project, Commit, Git, Update Info, Stash/Shelf, Terminal, or Notifications. Open the overflow menu for entries that are not pinned. |
| Editor | File, Diff, Compare, History, and Merge tabs. The highlighted rounded tab is active; click its close button or use its context menu. |
| Git tool window | **Log**, **Console**, and **Worktrees** share one tool window. Log shows branches, the commit graph, and the selected commit’s files and details. |
| Status and notifications | The queue icon at the far right of the status bar tracks running jobs. The bell at the top right opens notification history, including completed operations. |

Click an active tool icon to hide its panel. Right-click a tool icon and use **Move to** to change its dock position. Drag dividers to resize panes, and click the expand button in the Git tool window to enlarge it or restore its size. Dialogs with draggable headers can be repositioned without moving the workbench.

## Open and switch projects

Use `Ctrl+O` to open a folder, or **Recent projects** beside the project name to reopen one. When prompted, choose the current window or a new window. Removing a recent entry removes the shortcut, not the folder.

The **workspace folder** and **active Git repository** can differ. A workspace may be a repository subfolder or contain multiple repositories. File shows the workspace tree; Commit, Log, and branch actions target the active repository. Check the repository and branch before operating across roots. See [multiple repositories](./worktrees).

## Find Action

1. Press `Ctrl+Shift+A` or click the toolbar search icon.
2. Type a command name, such as `Stash`, `Worktree`, or `Settings`.
3. Select with the arrow keys and press Enter. Press Esc to close.

When this guide says “open through Find Action,” it means this dialog. Commands that need a repository, file, or commit selection become available in the relevant context. Close an input dialog before invoking another command. Features without a default shortcut remain available through menus or Find Action.

## Editor tabs

Click a tab to switch views. Its context menu can close the current tab, other tabs, tabs to the right, or all tabs. “To the right” follows the visible tab order. Unsaved or unapplied edits may block closing or navigation until you save or confirm discarding them. Closing a diff only closes the view; it does not roll back a file.

Ordinary file tabs retain their cursor or selection, scroll position, undo/redo history, and in-file search settings when you visit another file, the workspace, history, or a diff. Saving keeps the tab's undo history; undoing to content different from the saved version marks it unsaved again. Closing and reopening a tab reads the file afresh. These editing states belong to the open tab and do not survive closing it or restarting the app. A search-result jump runs once, so returning to the tab preserves any position you moved to afterward.

Copy, Cut, and Paste from an ordinary file editor's context menu show a pending status. A failure keeps the document intact and offers Retry and Dismiss. You can continue editing while waiting, but Cut or Paste only applies to the original text and selection. Changing the text or selection clears an old error; start again from the menu. Switching tabs prevents an old request's result or error from affecting another file.

## Commit tool-window layout

Search for **Commit Tool Window** in Find Action, or use **Settings → Git → Commit tool window mode**. Choose **Docked**, **Window**, or **Float**. These are presentations within the app; Float overlays part of the workspace. Switching to File and back preserves the commit draft.

**Toggle Commit Controls** shows or hides the commit message area. `Ctrl+K` returns to the commit UI. Check this setting if the message editor seems to be missing.

## Refresh and background work

File changes normally refresh automatically; press `Ctrl+R` when needed. Local refresh checks disk state. **Fetch** contacts a remote repository. After a manual Fetch, Pull, Push, or Update Project starts, the status bar names the current operation and a notification shows that it is in progress. The result is reported when it finishes. The bottom-right task queue still shows progress and cancellation. Switching views does not cancel them. See [Console and jobs](./terminal) when an operation fails.