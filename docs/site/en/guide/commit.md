# Commits & changelists

## Selection, checkboxes, and staging

The commit tree compacts single-child directory chains and shows change counts beside folders. Renamed files show their origin in muted text. The tabs at the top switch between Commit and the configured Stash/Shelf views without clearing the commit draft.

Use the eye menu to toggle **Show Unversioned Files Separately**. Changelist mode separates untracked files by default; turn this off to show them in the active list. Staging mode puts them under **Unstaged** by default and saves its own preference. This changes where files appear, not what is staged or checked for commit.

In Changelist mode, **Eye → Group By → Staging State** shows staged and unstaged changes separately. A partially staged file appears on both sides; open either row to compare that side. Switching the view keeps your commit checks and changelist assignments.

Unresolved files appear once under **Merge Conflicts**, above both changelists and staging groups. They are not included by a checkbox or a normal stage command. Right-click the group or file and choose **Resolve Conflicts…** to open the merge tools. **Show Diff** still opens a read-only comparison.

Use the gear in the Commit panel to set the author (`Name <email>`), author date, sign-off, and Git hooks. Overrides appear under the message. Click the author name to edit it or use the clear button next to the date to restore the default. Leave the author and date blank in Amend mode to keep the original values. Sign-off adds a `Signed-off-by` trailer, not a GPG or SSH signature. In Staging mode, **Commit All when Nothing Is Staged** includes tracked changes only, and a nonempty index still commits only staged content.

![Commit options in the Windows desktop app](/screenshots/commit-options-en.jpg)

**Run Commit Checks** checks whitespace in the exact candidate without making a commit or running hooks. Enable the pre-commit whitespace check to apply it automatically. The Commit panel shows the result and affected file lines. If the changes or selection are updated, use the rerun button to check again. OpenIDEA's language services, formatters, Ruff integration, and IDE test-run configurations are not included.

Clicking a file **selects** it without opening a new editor. An active Commit diff preview follows the selection. In the eye menu, choose **Show on Double-Click → Follow the Interface, Diff, or Source**. By default, activation in the Commit tool window opens a diff; Enter follows the same preference as double-click. The explicit **Show Diff** command always opens a diff. Ctrl-double-click (Command-double-click on macOS) toggles a file selection once. Double-clicking a folder or group toggles expansion once. A **checkbox** controls the file scope of a changelist-mode commit. Double-clicking the checkbox keeps the editor closed. **Stage** writes content to Git's index. These are separate states.

In Staging mode, the toolbar `+` stages changes to all tracked files and leaves untracked files alone. Use the file tree context menu to stage or unstage selected files. The toolbar wraps when the pane is narrow.

In Staging mode, press `F4` on a **Staged** row or right-click it and choose **Show Staged Version**. The separate **(Staged)** editor saves only to the Git index (`Ctrl+S` / `⌘+S`). **Show Local Version** opens the worktree copy, and **Compare** opens the comparison with HEAD or the local copy. If another Git action changes the staged version, saving is rejected and the draft stays open; review it before choosing **Reload Staged Version**. This editor supports regular UTF-8 text with native Git.

Right-click a file in the Commit tree and choose **Show Three-Side Diff**, or choose **Compare → Compare Three Versions** in the staged editor. The view aligns HEAD, the staged index, and the local copy in three columns. Edit writable text directly in the middle or right column. Press `Ctrl+S` in that column to save to the index or the local file, respectively. The comparison and standalone editors share their drafts. If you switch files or close the comparison, you can continue editing an unsaved draft in its file tab. The toolbar arrows navigate between differences. In staging mode, use the arrows next to a changed block: the local arrow stages the block, the HEAD arrow unstages it without changing the local file, and the middle arrow restores the local block from the index in the editor. You can undo that restoration before saving it to disk. Each action affects only that block. If the staged column already has an unsaved draft, staging or unstaging edits the draft and waits for you to save it. When you open a comparison for multiple selected files, the left and right toolbar arrows switch files in the same tab. When difference navigation reaches a file boundary, follow the prompt to continue to the neighboring file. Transfers are unavailable if a required version is missing or the file is renamed, binary, or too large.

**Batch Add to VCS:** Ctrl/⌘-click or Shift-click unversioned files, then right-click a selected row and choose **Add to VCS**. You can also check several unversioned files and right-click one of those checked files to add the checked group; the menu shows the count. An explicit selection of multiple rows takes priority. Right-clicking an unchecked, unselected file adds only that file. Checks in other groups are excluded. `Ctrl+Alt+A` (`⌘+Alt+A` on macOS) follows the same rules and uses checked unversioned files when there is no unversioned row selection. Other context-menu actions continue to use row selection.

**Deleting a newly added file:** In Changelist mode, a successful deletion in File also cancels that file's uncommitted addition in the index, then refreshes Commit and folder markers. Deleting a previously committed file still leaves a pending deletion. Staging mode keeps the index independent. If an older version or an external deletion leaves `AD` (added in the index, deleted in the working tree), right-click that file in Commit and choose **Unstage** to cancel the addition. Refresh only reads status; it never discards staged content. The File refresh button reloads both directories and Git status.

| Mode | Setting | What gets committed |
| --- | --- | --- |
| Changelist (default) | Settings → Git, staging mode off | Check the files for this commit; changelists organize changes by task |
| Staging | Settings → Git, staging mode on | Stage files or selected changed lines first; the commit uses the index |

In **Changelist** mode, look for **Staged** above the message when no files are checked and the index contains changes. **Commit Staged** and **Commit Staged and Push…** use only the staged versions. Checking files switches the counts and filename suggestions to your selection. The **Staged** indicator also applies when amending HEAD. Amending an older commit in this mode leaves out staged changes unless you select them. Check files explicitly when blocks are assigned to changelists.

For a commit containing only part of one file, use [partial staging](./diff) and inspect Staged in staging mode.

The message editor warns if the subject exceeds 72 characters or runs directly into the body. **Add blank line** inserts the separator; Undo removes it. These are editing hints, not commit blockers.

## Create a normal commit

1. Press `Alt+0` to open Commit or `Ctrl+K` to focus the commit message.
2. Expand directories to inspect changes. Folder checkboxes include or exclude their files; the composer shows how many files are included. Use **View Options** (the eye icon) to switch between a directory tree and flat paths, and drag the divider above the message to resize the composer. `M` means modified, `A` added, `D` deleted, and `?` untracked; renames include source information.
3. Double-click each file to open the full diff. Enable **Preview Diff** in the toolbar for an embedded diff of the selected file, or use **Select Opened File** to find the active editor’s changed file in the tree. Include new files in version control or check them in the commit scope.
4. In Changelist mode, check the intended files. In Staging mode, use **Stage** in the context menu and review the Staged section. **Unstage** leaves disk edits intact.
5. Enter a message: summarize the purpose on the first line, then add a blank line and details if needed. Check **Run Git hooks**, then Commit. While the commit is running, the button shows **Committing** and the status bar names the current operation.
6. Wait for the result and inspect the new Log entry and its files. On failure, read the message and Console, resolve the cause, and retry with the preserved draft.

A staged deletion and a file at the same path on disk appear as one row marked **File on disk** in the default changelist. Checking that row uses the contents on disk. With no files checked, **Commit Staged** keeps the deletion. Choose **Unstage** from the context menu to undo the staged deletion and keep the local file. Staging mode still lets you inspect both sides separately.

![Commit and the side-by-side diff](/screenshots/commit-diff-en.jpg)

Outside the message field, `Ctrl+K` and `Ctrl+Alt+K` open and focus the field without committing a saved draft. Review the files and message, then press `Ctrl+K` in the field to commit or `Ctrl+Alt+K` to commit and open Push. The Push dialog opens only after a successful commit in the current repository. Confirm the push separately. On macOS, use `⌘` and `Option` in place of `Ctrl` and `Alt`.

Click the history icon or press `Ctrl+M` in the message field to open recent messages for this repository. Use the arrow keys and `Enter` to restore the full message, or `Esc` to close the menu and keep your draft. Press `Ctrl+Enter` to commit, or `Ctrl+Alt+Enter` to commit and open Push (use `⌘` instead of `Ctrl` on macOS). The status legend counts included files by change type, not by the highlighted rows.

**Commit and Push** connects the commit entry point to the Push dialog. In a narrow panel, the buttons can wrap while keeping their text labels. You still need to inspect the push destination. A refresh warning after a successful commit does not mean the commit failed; check Log before retrying.

In the commit message, `Ctrl+Space` suggests repository-relative paths from the files included in this commit. After five matching characters, a filename may appear automatically. Use the arrow keys and `Enter` or `Tab` to accept, or `Esc` to close. If no automatic suggestion is selected, `Enter` inserts a new line.

On a new line, type `Co-authored-by:`, `Signed-off-by:`, `Reviewed-by:`, `Acked-by:`, or `Tested-by:` to suggest authors from the current Git history. Choose a `Name <email>` with the keyboard or mouse. This edits the commit message only; it does not change the commit author.

## Organize work with changelists

1. Click **New Changelist** and enter a name such as `Search improvements`.
2. Select files in Changes and choose **Move to Changelist**, or drag them to the target list.
3. Use the list menu to make it active, rename it, or delete it. The active list receives new changes; deleting a list does not delete files from disk.
4. Check only the current task's files when committing. A changelist does not create a Git branch or push anything.

Enable Settings → Git → **Allow per-hunk changelists**, then open a file from a changelist in **HEAD → Local** Diff. Click the list name beside a block to assign it. One file can appear in multiple lists with a Partial marker. File, folder and list checkboxes select only that list’s blocks; the multiple-file **Commit Files** dialog uses the same scope.

New independent blocks join the active list; uniquely matched blocks retain their owner after line shifts. Merged, split or ambiguous edits show Review needed. Refresh, review every block in the file, then reassign. Checks preserve the preview from selection time: changed content or ownership rejects an old commit. Uncheck and review before checking again, or reopen the commit dialog.

A whole-file move or drag replaces all block assignments for that file. Deleting a list moves only its blocks. Disabling the setting disables assignment controls but preserves existing ownership and commit scope. With partial assignments present, explicitly check files instead of implicitly committing the index with no selection.

Partial commits retain unselected worktree content and compatible staged changes; overlapping staged changes are rejected before committing. New text files and file deletions are supported. Use whole-file assignment for empty files or mode-only changes. Binary/large files, symlinks, custom filters/encodings, rename comparisons and WSL Git do not support block assignment. Commit non-regular files separately when also committing partial files.

## Commit selected files

Choose **Commit Files** from a file context menu. Inspect the file list, enter a message, and submit. This dialog owns its message and selection; it does not replace the main panel's draft. A highlighted row does not mean every file has been checked.

## Amend a commit

Enable **Amend**, wait for HEAD's full message to load, then edit the message or include additional files and commit. Turning Amend off restores the ordinary draft. Amend changes the commit ID. Coordinate with collaborators before replacing a published commit; the next push may require force-with-lease. See [history rewriting](./rewrite).

Open the arrow beside **Amend** to search commit targets by title or hash. The first option shows the subject of the latest commit. Use the arrow keys to move the highlight, `Enter` to choose, or `Esc` to close. The list is independent of Log filters: it checks up to 20 commits on the current first-parent chain and stops at a merge or known remote-tracking history. Selecting a target loads its message and adds its historical files to the top of the Commit tree. Double-click a historical file or press `Enter` to compare it against the parent commit. Checking files for the current commit only affects the live changes. Selecting a target does not write to Git. **Amend Commit** applies the checked files or selected sections (the staged content in Staging mode) to the target and replays subsequent commits. If replay conflicts, the branch and index stay unchanged. Use **Keep as Amend Commit** in the notification to append the prepared changes as an `amend! <target hash>` commit. This does not rerun hooks or push. If the branch, HEAD, or affected index entries have changed, prepare the amendment again.

## Roll back, ignore, or stop tracking

If a file still exists after you stage its deletion, Rollback asks before overwriting it with the HEAD version. To keep the local file, cancel the rollback and choose **Unstage**.

Rollback supports existing and new files. Existing files are restored to HEAD. If the selection includes new files (including added or staged files), an extra confirmation explains that rollback will delete them. Cancel preserves all selected files and staged content. Continue deletes only the selected new files and removes their index entries; unselected files are preserved.

Save or close unsaved editor tabs for the selected files first, and finish or close their merge editors. Wait for loading, saving, or file operations to finish before retrying. Affected editors are temporarily read-only during rollback. Successful writes close their old content tabs; failed files keep their text. The editor that remains displayed also keeps its selection and undo history. Reopening a successfully restored file reads its current disk content.

| Command | How to use it | Result |
| --- | --- | --- |
| Rollback | Select changes, inspect the rollback dialog and options, then confirm | Discards the selected local edits; preserve anything needed in Stash or Shelf first |
| Ignore | Use Ignore on untracked paths | Adds `.gitignore` rules, which can be committed for the team |
| Stop Tracking | Open the dialog for tracked files | Removes files from the index while retaining them on disk; optionally add `.gitignore` rules, then commit the index change |
| Open .git/info/exclude | Find Action | Opens Git's local exclusion file; these rules are not shared by ordinary commits |

Adding an already tracked file to `.gitignore` does not stop tracking it. Deleting a file in File moves it to the recycle bin; rolling back changes is a different operation.

## Keyboard navigation

Changes supports arrows, Home/End, and PageUp/PageDown; Left/Right collapse or expand. Shift extends a selection, Ctrl allows independent navigation, Space toggles checkboxes, and Shift+F10 opens the context menu. **F4 in Changes opens the file editor**. In the File tree, F4 opens an applicable diff instead.
