# Log, history & comparisons

## Browse Log

Changed Files compacts single-child directory chains and shows change counts beside folders. Flat mode shows file names and parent paths separately; renames also show their origin.

Repositories open on **Commit history**. In classic layout, click the **Git** tool icon, then select **Log**. Graph lines show parent relationships; rows show messages, authors, dates, and branch/tag labels. Select a commit to read its full message, parents, and Changed Files. Open a changed file to inspect that commit's diff.

**Go to hash / branch / tag** adds a task while resolving the target and reading its history window. Once found, the target is selected and scrolled into view while its details load independently. Slow or failed details do not block navigation; retry a failed read in the details area. The same applies when the left arrow key jumps to a parent that has not been loaded yet.

While reading, the details area and task queue identify the revision being loaded. On failure, the details area keeps the error and a **Retry** button. Retrying details preserves multiple selections and the Shift-range anchor. A successfully loaded empty commit explicitly shows that it has no changed files, distinguishing it from loading or failure.

Clicking the focused commit again, or pressing an arrow key beyond the first or last row, keeps loaded details visible and shares any pending read. Adjusting multiple selections without changing the focus also avoids another read. After a failure, click the commit or **Retry** to read it again. Changing commits, reloading history, or a change in commit metadata still refreshes the details.

A faint blue background marks commits reachable from the current HEAD in the loaded history. Unmerged side branches are not tinted. Filtering to HEAD or the current branch hides the tint; the active selection uses a stronger highlight.

![Example commit graph and branch list](/screenshots/history-en.jpg)

Ctrl-click selects multiple commits; Shift extends a range. The context menu can copy a revision, create a branch/tag, check out, compare, cherry-pick, or [rewrite history](./rewrite). Write actions depend on the number selected and repository state.

With focus in the commit list, **Ctrl+A** (**Cmd+A** on macOS) selects all currently loaded commits, including rows outside the viewport. Tree mode uses displayed commit order and excludes group headings. Select-all preserves the current focus, details, and scroll position; Shift+arrow then starts a range from the focused commit. It does not load more history or automatically select commits added by pagination or refresh; select all again when needed. In a filter input, the shortcut still selects text only.

Use **Page Up / Page Down** to move the selection by the current viewport height and **Home / End** to reach the first or last loaded commit. Hold **Shift** to extend or shrink a range. Tree mode counts group headings toward the page height and skips them as selection targets. **Shift+F10** or the menu key opens the focused commit's menu while preserving an existing multiple selection; **Escape** returns focus to the row. Navigation remains available while details load and does not reclaim focus after you move to a filter field.

## Filter and locate commits

1. Use **Text or hash** for a message or hash; the adjacent buttons toggle regular expressions and case matching.
2. **Branch** offers HEAD, favorites, and searchable local/remote references. **Select…** combines branches and accepts comma-separated glob patterns (`feature/*`), exclusions (`-feature/old`), or revision ranges (`main..feature`).
3. **User** offers authors from the repository history and **Me** (the configured Git email). **Select…** combines people or accepts custom names and emails.
4. **Date** offers the last 24 hours, 7 days, 30 days, or year. **Select…** sets either or both inclusive dates. **Paths** accepts one repository-relative path per line or lets you select multiple files and folders in the tree. Use typed paths for files that no longer exist.
5. The pickers apply their changes to the current query. Use the small × beside a filter to clear just that condition, the toolbar × to clear all, or **Recent Filters** (clock icon) to restore a previous combination in the current Log view.
6. Additional controls include date/topological ordering, First parent, and hiding merge commits.
7. Enter a revision in **Go to Hash / Branch / Tag** and press Enter to locate it. If it is outside the loaded window, related history is loaded. Use the return-to-latest entry point to return to the current tip.

![Commit history toolbar with the Date menu open](/screenshots/history-filters-en.jpg)

Confirming an input-method candidate does not apply filters or navigate; press Enter again after completing the text. Holding Enter or adding Ctrl, Alt, Shift, or Meta does not repeat these actions. Commit rows support continuous Up/Down navigation and Shift selection; ordinary Enter opens the commit's diff.

**Apply** shows a loading icon while history is being read. Repeated clicks or Enter presses share the current read for the same filters. You can still change filters and submit a new query; an older result cannot replace it. Applying again after the read finishes starts a fresh query, and failed reads can be retried.

After a newer query or commit navigation, an older query finishing will not scroll the list back to the top. A newer selection made while the graph or tree layout is pending is also preserved.

While a query is pending, you can still select commits, use Ctrl/Shift for multiple selections, or deselect them. When results arrive, newer selections that remain in the results keep their details and list position. Filtered-out commits are removed from the selection, and an intentional empty selection stays empty.

Background refresh also preserves selections that still exist. If the focused commit disappears, details move to another selected commit. If the Shift-range anchor disappears, further ranges start at the current commit. Background refresh respects deliberate deselection; applying a query again still restores a single selection.

**Load more** scrolls into view after the last loaded commit and leaves view when you scroll back up. Automatic loading at the boundary still works; use the newer-record controls above the list when viewing an older history window. Wide graphs can be inspected horizontally. The graph column is another presentation of the same commits.

Hover over a graph line to see its branch label or short hash; a joining curve shows the destination lane's label. Hover over a dot for the current commit's references or short hash. Clicking, double-clicking, or right-clicking an ordinary line still operates on the commit in that row.

In the flat view, two arcs mark the commit shown in the details pane, even when several rows are selected or no parent lines are visible. Lines and collapsed arrows to its direct parents get thicker, and the parent nodes grow slightly. Branch colors stay the same. At crossings, the thick line stays on top. Hover over the crossing to see its label. Each thick line stops at its parent or at the end of the loaded history if the parent has not loaded yet. With multiple commits selected, the graph traces only the commit shown in the details pane.

The flat graph collapses uninterrupted lines when two loaded connection points are more than 20 rows apart. Colored arrows mark both ends. Hover for the target short hash, then click to select and scroll to the other connection point. You can also press **Shift+F10** on an arrow's row and choose **Follow connection up/down**. The target may be a commit where another line joins. Short lines, forks, and joins remain visible. A line whose other endpoint has not loaded stays complete until that endpoint arrives. Enable **Show long edges** in the additional options to restore all lines while keeping your selection and reading position. This preference lasts for the current session and resets on restart.

When a row has several collapsed connections, **Follow connections** opens a submenu ordered from left to right in the graph, keeping ordinary commands in place. Hover, click, or press Enter, Space, or Right to open it. Left or Escape returns to the parent menu; another Escape returns to the commit row. Tab closes both menus. The submenu opens to the left near the right edge of the window and scrolls when necessary. A single connection remains a direct command in the parent menu.

Each parent hash in the commit details is clickable, including additional parents of a merge. Tab to a parent and press Enter or Space to navigate with the keyboard. Loaded targets are revealed immediately; other targets show a waiting indicator while a nearby history window loads. Your Go to draft is preserved. If filters exclude the parent, a notice offers **Clear filters and go**; filters are only removed when you choose it. Hover a parent hash to see its full revision number.

The Left arrow also preserves your Go to draft when navigating to the first parent. Selecting another commit while navigation is waiting ends that jump and restores the input. Any read already started remains in the background task list until it finishes.

Reference labels reserve space for the commit subject. **Compact references** shows the first reference and the remaining count, such as `+3`. Turning it off shows all names, with an ellipsis when space is limited. Hover the label for all references allowed by the current display options, or hover the subject for its full text. The selected commit's **References** detail lists every branch and tag pointing directly to it on separate lines, ready for text selection and copying. **Tag names** only affects the row; tags remain in the details. This list contains direct references, not every branch that contains the commit.

Revision ranges such as `main..feature`, `main...feature`, or `feature^!`, and other filters, can hide parent commits. A short dotted endpoint marks direct parents absent from the current results. When a normal straight parent line is also present, the dotted hint branches beside it so the solid line cannot cover it. Hover over the graph to read the hidden parents' short hashes; its accessible description provides the same information. Excluded history does not leave empty lanes running through the list. If a parent belongs to a later page, loading that page reconnects the normal graph line. Plain branch names and inclusive ancestor revisions keep the full-history graph behavior.

**Load newer commits** adds a task identifying the source repository until reading finishes. If history changes during the read, the existing list and selection stay intact and an error appears. Click again to retry, or use **Back to latest** to reload; incompatible pages are not joined into a discontinuous history.

**Load more** also checks the join with the last commit in the current list. It relocates that commit when history changes. If history shifts again during the read, it keeps the list and selection and reports that you can retry. The task remains until reading finishes; repeated clicks do not start duplicate loads.

When several pages are loaded, background refresh checks each join and updates the list only after all reads succeed. If history changes cause a discontinuous page or duplicate commit, the current list, multiple selection, and details stay intact and a refresh error appears. Refresh again to retry.

If the initial history query or a filter fails, the filter bar stays available so you can correct the condition, clear it, or use **Retry** in the error area. The failed view does not present old commits as current results. Retry uses the current input conditions and returns focus to the message filter.

**Log list mode** selects a flat list or branch-oriented tree. Tree mode creates a group only for a commit chain that has not been shown yet. Branches pointing to the same commit or an already displayed ancestor do not add empty headings; their references remain on the commit and can also be found in the branch list on the left. Other loaded commits appear in the **Other** group.

**Rebuild index** rebuilds a local index used for filtering; it does not create or rewrite commits. If filters return nothing, Clear them and check the revision scope.

While a history query is running, **Loading commit history…** appears and the bottom-right task queue identifies the repository. The task disappears only after the query settles; only a genuine empty response shows no matches. While rebuilding, the button shows **Rebuilding…** and the bottom-right task queue identifies the repository's index task. You can keep filtering and browsing. Returning to the same repository does not start a duplicate rebuild. Completion updates the index status; after a failure, read the error and retry with the enabled button.

## Compare commits or compare with local

The Changed Files tree in Log and the comparison file tree each have one Tab stop. Use `↑` / `↓` for adjacent visible rows, `Home` / `End` for the boundaries, and `PageUp` / `PageDown` for a viewport-sized move. `Ctrl+Home` / `Ctrl+End` (`Cmd` on macOS) also reach the boundaries. On a folder, `→` expands it, then enters its first child; `←` collapses it or moves to its parent. Type a name prefix to locate a row, or repeat an initial to cycle through matches. Navigation moves focus only. Enter opens the file; Space performs the existing selection action, which opens a diff in the comparison view. Press Tab again to leave. Scrolling, refreshing, and switching between tree and flat modes retain a still-valid focused path.

- Select two commits and choose Compare, then inspect changed files and their diffs.
- Select one commit and choose **Compare with Local** to compare it with the working tree.
- Use Combined Diff to read multiple changed files together. Open a local file through File when you need to edit it.

In the comparison file list, click, double-click, or press Enter to open a diff. Right-click opens a file menu with Show Diff, Show History, and Copy Relative Path. With a file row focused, press `Shift+F10` or the menu key to open this menu, use arrow keys to choose an action, Enter to run it, and Escape to return to the file row. Refreshing, swapping direction, or switching comparisons closes an older menu.

The direction determines what counts as added or removed. Read labels again after swapping sides or changing a target. Comparing does not write files.

Starting the same comparison again from a menu reuses its tab and reads the direction requested by that action, even if you previously swapped its sides. Switching back to the tab or using its **Refresh** button preserves its current direction. This applies to commit comparisons, reference comparisons, and comparisons with the working tree.

**Swap** can place the working tree on the left; additions, deletions, and rename source/destination paths reverse accordingly. Reading does not reorder targets by author date. Even when a parent has a later date than its child, the comparison follows the direction shown in the interface.

The comparison tab and heading update after **Swap**. History, repository-at-revision, and comparison tab titles also follow the interface language. Full commit object IDs may be abbreviated; branch names, tags, and revision expressions retain their full target. When space is limited, hover over a clipped title to read it in full. Toolbar actions remain visible in narrower windows.

When **Find Action** opens **Compare with Branch or Tag** or **Show Repository at Revision**, the action belongs to the project where it started. If you switch projects or active repository roots, or reopen the project while references or your input are pending, the old input will not open a comparison or revision tab in the new project. Start the action again from the current project.

## File history

1. Choose **History / Show History** from Changes, File, or a changed-file menu in Log.
2. Select a revision to inspect its changes. Enable **All branches** if needed.
3. Use **Compare with Local** to compare against the current file.
4. Load additional history to inspect older records; use Retry after a loading error.

Press `Tab` to enter the revision list, then use `↑` / `↓` to select adjacent revisions, `Home` / `End` to reach the first or last loaded record, and `PageUp` / `PageDown` to move by the visible window size. Selection immediately shows diff loading progress, and navigation remains available during the read. Press `Enter` or Space to retry a failed diff. The list has one Tab stop; press Tab again to leave it. Navigation does not fetch another page; use **Load more** for additional records.

The revision list also accepts `Ctrl+Home` / `Ctrl+End` (`Cmd+Home` / `Cmd+End` on macOS) to select the first or last loaded record, then continue immediately with the arrow keys. These shortcuts move selection and the viewport together. The same shortcuts inside the diff editor retain their editor behavior.

History follows earlier paths across renames. A first commit, deleted file, or merge commit may legitimately have an absent side; that alone is not a load failure.

Load more checks the preceding page's last record and historical path. If added, removed, or rewritten history prevents a continuous join, the current list, selected revision, and diff stay visible. Use **Refresh** in the toolbar to reload the history. Ordinary read failures still support **Retry**. Pagination follows renames from the history tip, so earlier records remain available after a rename instead of ending the list prematurely.

## Browse the repository at a revision

File history pages, revision diffs, directories, and file contents appear in the bottom-right task queue while being read, with their target and source repository. Revision-specific reads also show the revision. Click the task indicator to inspect concurrent reads. Entries end on success or failure; errors remain in their panels with retry controls. Closing a tab or switching projects does not prematurely mark a pending read as finished or send its result to the new page.

Select a Log commit and use **Show Repository at Revision** in its context menu. Alternatively, press `Ctrl+Shift+O` and enter HEAD, a branch, tag, or commit. Browse directories and choose a file to read its historical text. **Up** goes to the parent, **Show History** opens file history, and **Compare with Local** compares it with the working file.

Each tab keeps the version resolved when it opens, with its snapshot shown in the toolbar. If a branch moves later, directories, previews, comparisons, and restoration still use that snapshot. **Refresh** resolves the original name again and clears the previous selection; closing and reopening also gets the new version. Opening an existing tab preserves its position and snapshot. **Retry** after a read failure keeps the snapshot already resolved.

**Restore** writes the selected historical file into both your working tree and staging area. Verify the revision, path, and any local content that may be overwritten before confirming. Review and commit the restored changes. Reading a revision and restoring it are separate actions.

Save or close unsaved editor tabs for the affected files first, and finish or close their merge editors. Restore keeps these drafts intact. Wait for file loading, saving, or other file operations to finish before retrying. Affected editors become temporarily read-only and show **Restoring file…**. Successful writes close their old content tabs; reopening reads the disk version. Failure keeps the file tabs and text; resolve the reported cause and retry.

Binary or oversized content, invalid revisions, and unreadable objects produce messages. Retry or select the revision again; an error does not mean the file is empty.
