# Files & editing

File shows the workspace's files, including unchanged ones. It also works with ordinary folders that are not Git repositories.

## Browse and edit

1. Click **File** on the left stripe or press `Alt+1`.
2. Expand directories using their arrows. Loading is on demand; unopened subdirectories are not all scanned in advance.
3. Single-click to select. Double-click or press Enter to open a text editor. Edit and press `Ctrl+S`; the unsaved marker clears when saving completes.
4. The editor context menu provides Undo, Redo, Cut, Copy, Paste, Select All, and Save.
5. Besides New/Refresh, use **Locate current file** (crosshair) in the toolbar to scroll to and select the active editor or Diff path.

Locate shows a spinner while reading directories. If a filter hides the target, it is cleared after the file is found. Switching projects or editor tabs, or changing the tree selection/filter, cancels the pending locate so it cannot jump back to an old target. If reading a directory fails, click Locate again to retry.

![The Files view with a file tree and an open editor tab](/screenshots/files-en.jpg)

The screenshot shows the default repository **Files** view. In classic layout, open **File** on the left stripe as described above.

Git markers show changes. Parent-directory markers summarize changed descendants. With compact directories enabled, a loaded single-child directory chain can appear as `src/components/ui`.

## Create, rename, copy, move, and delete

| Operation | Steps |
| --- | --- |
| New file or directory | Select the destination directory, use a toolbar button or **New File / New Directory**, enter a name, and confirm |
| Rename | Select one item and press F2 or choose Rename; enter its new name. Open editors follow the new path |
| Copy To | Select items, choose **Copy To**, enter the destination directory, and confirm; originals remain |
| Move To | Choose **Move To**, enter the destination directory, review the list, and confirm |
| Delete | Select items, then press Delete, use the toolbar trash icon, or choose **Delete…** in the context menu; confirm to move them to the system recycle bin. Unsaved editor drafts prompt a second confirmation to discard them |

Existing destinations are not silently overwritten. A batch can partly succeed; inspect each result. Failed recycling preserves the source instead of falling back to permanent deletion. Restore files through Windows Recycle Bin, then refresh gitx.

Files that fail to recycle keep their editor drafts and unsaved markers, so you can save or retry deleting them. A tab closes only after its file is recycled successfully and its draft still matches the confirmed content. Edits made during confirmation or recycling remain open with a notice that the file was deleted on disk.

Once confirmed work starts, File and the bottom-right task queue show its name and workspace path, then follow the refresh and opening stages until the work finishes. Waiting for confirmation does not start a running task. Saving a file in an ordinary non-Git folder also appears in the queue.

Disk results are reported immediately with the source folder, operation and completed/failed counts, without waiting for the directory refresh. Counts refer to selected file or folder entries, not every file inside a folder. Failure notices remain until dismissed. Switching projects does not cancel an operation already dispatched; its result still identifies the source folder and does not update the new project's tree or editors. If a later view update fails, refresh the view instead of repeating the file operation.

A directory cannot move into itself or a descendant. Repository roots, conflicted files, destinations outside the workspace, and some link or cross-volume operations have restrictions. Read the failing path and reason before retrying a partly completed operation.

## Select and drag items

Ctrl-click (Command-click on macOS) toggles an item. Shift-click extends a range. With these keys held, a double-click updates the selection once and leaves the editor closed. Double-clicking a folder row, its arrow, or the project name also toggles expansion just once. Dragging to a directory normally moves the selection. Hold Ctrl or Alt to copy. Dropping in the root background targets the workspace root. Review the confirmation after dropping.

Delete acts only on selected items. After deselecting everything, it does not act on the focused row alone. If a refresh finds that a selected item disappeared or changed between a file and a directory, that selection is cleared while other valid selections remain. Select the replacement explicitly before acting on it.

Drag one or more files from the file tree and pause over **Local changes** (**Commit** in the classic layout) to reveal the changelists. Drop on a list heading to assign eligible changes to that list. This does not create a Git commit.

Hover over a collapsed directory while dragging to expand it. Moving between that row's icon and name keeps the original hover delay. Leaving the target, ending the drag or switching projects cancels the pending action; a new drag needs a fresh hover before expanding a directory or switching panels.

## Useful context-menu commands

- **Copy Path / Copy Relative Path** copies absolute or workspace-relative paths; multiple items can be copied together.
- **Reveal** shows the target in the system file manager.
- **Open in Terminal** starts terminal work in the target directory.
- **Show Diff / History** applies to eligible files in the active Git repository. Files in another repository or an ordinary folder generally open as text.

**F4 in File opens Diff**. Use Enter or double-click to edit. See the [shortcut reference](./shortcuts).

## Hidden and ignored files

Open **Settings → Project Files** to show hidden files, show ignored files, or compact directories. These settings are independent of Commit's ignored-file setting. `.git` metadata is not treated as an ordinary editable project tree.

**Filter loaded files** filters only nodes already loaded. Use `Ctrl+P` or `Ctrl+Shift+R` for a workspace-wide search. The toolbar locate icon scrolls to and selects the active editor/diff file in the tree. See [search](./search).

## Text editing limits

Choose **Format Document** in the context menu or press `Ctrl+Alt+L` (`Cmd+Option+L` on macOS). JSON/JSONC, JavaScript/TypeScript, CSS/SCSS/LESS, HTML/Vue, Markdown/MDX and YAML use dedicated formatters. Other supported code languages reindent the document; unknown formats show a message. Valid JSON objects and arrays in plain text files are detected automatically.

Formatting uses two-space indentation. Strict JSON only changes whitespace, preserving large numbers, duplicate keys and string escapes. Invalid JSON or code syntax errors display a reason and keep the original text. Formatting is a single undoable edit; save with `Ctrl+S`. It preserves the BOM, first line-ending style and whether the file ends with a newline. Whole-document formatting normalizes mixed line endings; undo restores their original sequence. Cancel from the progress message, or edit, change selection, rename, switch files or enter restore protection to discard pending results.

Use the arrows beside line numbers to fold or unfold code blocks. `Ctrl+Shift+-` folds all blocks; `Ctrl+Shift++` unfolds all (on the main keyboard, `+` is `Shift+=`). `Ctrl+-` folds the current block and `Ctrl+=` unfolds it; numeric keypad `Ctrl++` also unfolds it. Use Cmd instead of Ctrl on macOS. The context menu offers Fold All / Unfold All. All four commands are available in Find Action and can be rebound in Settings → Keymap.

Fold All includes nested blocks, so opening an outer block leaves its children folded. Folding does not edit the document or mark it unsaved. Folds survive tab switches, and navigating to a search result reveals its containing blocks. Common code uses syntax-based folding; unknown formats use indentation with a 5,000-line / 200,000-character scan limit per block. The character budget includes the first line, and larger blocks stay open. This only bounds indentation folding work; it does not limit opening, editing or searching the file. Large Fold All operations run in batches; editing, switching files or Unfold All cancels pending work.

The text editor provides lightweight syntax colors by file type, plus current-line, paragraph, matching-word, and adjacent-bracket highlights. Automatic word highlighting and caret-word search seeding handle short words; long lines remain readable, editable, and searchable manually. Omitting these helper highlights does not truncate the document.

After selecting multiple occurrences with `Ctrl+D`, context-menu Copy/Cut handles all nonempty selections in document order, separated by line breaks; empty cursors are ignored. Paste applies to every selection and cursor. If the clipboard has exactly as many lines as there are ranges, one line goes to each range; otherwise the complete text is inserted at each location. Cut and Paste undo in one step. Changing any range or switching files while waiting for the clipboard prevents the old operation from modifying the draft.

With text selected, `Ctrl+D` finds the next identical, case-sensitive match after the last selection. It wraps at the end of the file and skips existing selections. It searches the entire open document and also supports a selection spanning multiple lines. If the whole file is selected, or none of the remaining gaps can fit another match, the selections stay in place.

Switching to another file, the workspace, or a diff tab and back preserves every selection, cursor, and undo history, including while another file is still loading. Jumping to a new search result explicitly moves the cursor to that location. Closing and reopening a file starts with a fresh selection.

Right-click inside selected text to keep every selection and open the Copy/Cut menu, including immediately after returning to the file. Clicking outside selected text keeps the usual mouse positioning behavior.

`Ctrl+/` toggles comments on every line covered by a selection or cursor. Each line is handled once; unselected gaps and blank lines stay unchanged. If every selected nonblank line is already commented, comments are removed; otherwise comments are added to all of them. Undo restores the entire operation in one step.

`Alt+↑/↓` moves the current or selected lines, `Shift+Alt+↑/↓` copies them, and `Ctrl+Shift+K` deletes them; use Cmd instead of Ctrl on macOS. These commands, Select Word / Next Occurrence, and Toggle Line Comment are available in **Settings → Keymap**. Search by name or `Editor.`, then rebind, remove, or reset a binding; applied changes take effect immediately. They are also available in Find Action. Tab indentation, cursor navigation, and Undo keep their normal editor keys.

These defaults apply to file editor text: `Ctrl+D` selects the next occurrence and `Ctrl+Shift+K` deletes a line. Outside that text, Show Diff in Changes and the global Push action keep their existing defaults. Search fields, terminals, and dialogs do not run file line edits. Read-only and restoring files reject writing commands. Keymap checks for collisions with Save, file search, and other actions that can run in editor text.

When moving multiple selections, adjacent selected lines move as a group. A group already at the first or last line stays in place if it cannot move farther, while other groups can still move. All selections and the primary cursor are retained. A selected block covering the entire file leaves the text unchanged.

Moving, copying, or deleting lines preserves a leading UTF-8 BOM at the start of the file. It is not moved into the text, duplicated, or removed with the first line, even when all lines are deleted. Each operation can be undone in one step.

Renaming an open file to a different extension updates its syntax colors immediately; changing it to plain text removes the previous language colors. Unsaved text, cursors, selections, and undo history stay intact. Saving writes to the renamed path.

Text edits, in-file replacements, and saves preserve existing LF, CRLF, or CR separators at untouched positions, including mixed endings and a UTF-8 BOM. New lines use the first separator found in the file, or LF if the file has none. Undo restores deleted original separators, and the same rules apply when editing after a save.

The unsaved marker updates immediately while editing large files. Undoing or retyping the exact content of the last successful save clears it. Edits made while a save is in progress remain as a draft for the next save; a failed save keeps the draft and its unsaved marker.

The File tree, search results, and Commit's **Open File** read the complete UTF-8 text from disk using the same rules, without the former 5 MiB cutoff. Binary, invalid UTF-8, and unreadable files show a read-only message and cannot be saved as text. Editing needs memory for the entire document; large files omit the optional HEAD gutter comparison. A failed HEAD comparison does not prevent opening valid disk text. Resolve conflicts before saving normally. Find in File searches drafts; global search reads disk. See [search and replace](./search).

## See who last changed a line with Blame

Open a tracked text file in the working tree and save any edits. **Right-click a line number** and select **Annotate (Blame)**. You can also press Shift+F10 in the editor and choose **Git Blame…**. Right-clicking the text still opens the editing menu.

For untracked, ignored or empty files, GitX explains why annotations are unavailable. Once the repository has its first commit, staged new files can show “Uncommitted” and renamed files can show their original paths.

The gutter shows the short commit ID, date and author by default. Narrow editors collapse some columns automatically. Consecutive lines from one commit share a label. Hover over any annotation to see the full details and highlight other visible lines from that commit. Click a committed line’s annotation to locate its commit in **Log**, or right-click it to copy the full revision number. Uncommitted lines have no revision to open or copy.

Right-click a line number or annotation and select **Display options** to choose columns, color lines by commit date or author, or turn off the background. GitX remembers these choices. **Reset display** restores the default columns and colors.

Right-click a line number or annotation to **Hide annotations**, **Ignore whitespace** or **Refresh**. Hiding annotations, editing the file or switching away cancels the active Blame request. You can also cancel it from the **Background processes** list at the bottom right. Right-click a line number to start again. Editing hides annotations automatically. Save and enable them again to match the new lines. Staged and external file views do not offer annotations. If the disk copy changes, reopen the file. GitX reads and caches annotations in groups of consecutive lines and renders only the visible rows as you scroll. The raw Git output and the returned annotation data each have a 32 MiB limit.

When you return from history or another tab, GitX keeps the file’s **Ignore whitespace** setting. If the file and current revision are unchanged, GitX restores the verified annotations immediately. Hiding annotations, editing the file or closing its tab stops automatic restoration.

GitX refreshes visible annotations when it detects a change to the current branch or commit, even if the text stays the same. Copying a revision number and jumping to Log are disabled during the refresh. If GitX has yet to detect an external change, right-click a line number and choose **Refresh**.

## View the history of a line or selection

In a working tree text file, right-click a line number, a Blame annotation or the text and choose **Show History for Line**. For multiple lines, select the text and right-click inside the selection to choose **Show History for Selection**. You can also press Shift+F10. The menu shows the line numbers that GitX will trace. You can use this command with unsaved edits and with Blame off.

The new tab lists changes from newest to oldest. Click a row or use ↑ and ↓ to see the code before and after the change with the original line numbers. Drag the divider to resize the list. Switch between side-by-side and unified diffs from the upper right of the preview. In a unified diff, the two number columns show lines before and after the change. Deleted lines have only the old number, and added lines have only the new one. Right-click to copy a revision, or double-click or press Enter to locate it in Git Log. Load earlier entries at the bottom of the list.

**Local Changes** compares the editor snapshot with the current commit. A newly inserted line has only a local entry. Refresh reuses the snapshot from when you opened history. Reopen history from the editor to capture later edits or a new selection.

GitX uses `git log -L` to follow line shifts and Git-detected renames back from the current commit. When adjacent lines change together, Git may include the whole previous block. Shallow clones can show only the history available locally. Some merge commits have no separate line diff.
