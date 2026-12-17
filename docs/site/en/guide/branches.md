# Branches & tags

## Find and check out a branch

Click the current branch in the toolbar, or use Branches beside Log. Search by name; slash-separated names can be grouped into directories. Stars mark favorites, and recent branches make it easier to return. Settings controls grouping, recent branches, and tag visibility. The toolbar popup also searches Git actions such as Update Project, Push, and Remotes. Blue ↙ means incoming changes, green ↗ means outgoing commits. Branch rows show known counts; the title bar shows only the arrows. An incoming arrow can also indicate remote changes available to fetch.

In the branch popup opened from the toolbar or status bar, **click the branch name or its right arrow to open the actions menu, then choose Checkout to switch**; the star button only changes its favorite state. In the Branches panel beside Log, a single click selects or inspects a branch; **double-click or choose Checkout to switch**. Afterward, check the toolbar and Log's HEAD marker. If local edits would be overwritten, save, commit, or stash/shelve them before switching.

Opening the branch popup focuses its search field. `Tab` / `Shift+Tab` move between its available controls. `Escape` closes the popup and returns focus to its opener; when an IME candidate is active, cancel the candidate first. With a branch context menu open, `Escape` closes only that menu. Cancelling a New Branch or Rename dialog also returns focus to the original opener.

In either list, press `Down` / `Up` from the search field to focus the first/last result. In the list, `Up` / `Down` skip folders and section headings, `Home` / `End` reach the first/last reference, and `PageUp` / `PageDown` move by the visible height, scrolling to references that are not yet rendered. Navigation only moves focus; `Enter` performs that entry point's single-click action (filter Log in the side panel, open the actions menu in the popup). `Right` also opens actions in the popup. `Shift+F10` or the menu key opens the focused reference's context menu, and `Escape` returns to its row. Home/End in the search field still move the text cursor.

## Create, rename, and delete

Branches and tags can share a name. List actions retain the selected reference type when showing history, comparing, creating from a starting point, merging, or rebasing. For example, `refs/heads/topic` selects the branch and `refs/tags/topic` selects the tag. Log highlights rows matching its full reference filters and updates when filters change or clear. Manually entered short names still follow Git revision resolution; they do not imply a particular highlighted row.

| Task | Steps | What to check |
| --- | --- | --- |
| Create a branch | Choose New Branch from a branch or commit menu, enter its name and starting point, and choose whether to Checkout | The branch appears; the current branch changes only if checkout was requested |
| Check out a remote branch | Select its full name, such as `origin/feature/search`, then Checkout | Verify the resulting local branch and upstream |
| Rename | Choose Rename on a local branch, enter the new name, and confirm | The local name changes; do not assume the remote name was also renamed |
| Delete a local branch | Select a noncurrent local branch, choose Delete, and confirm | Verify the name and any unmerged-work warning |
| Delete a remote branch | Choose Delete on a remote branch and confirm | This changes the remote and affects collaborators; check the remote and full path |

**Copy Branch Name** copies the complete name. A tree row may display only the final component, so keep the parent path in mind.

After deleting a local branch, click **Restore** in its notification to recreate it at the saved commit without checking it out. The button is disabled while restoring. Failure shows the reason and leaves the action available for retry; an existing branch with that name is never overwritten. Closing the branch menu keeps recovery available; switching or reopening a repository invalidates the old notification. Dismissing the notification, displacing it with later notifications, or exiting the app removes this shortcut. Remote branch deletion does not offer this local recovery action.

Deleting a local branch or tag creates a separate backup reference. If the backup fails, deletion stops with an error and the original branch or tag remains; retry after resolving the error. Existing restore points are preserved. Tag backup and deletion share one Git transaction that checks the tag still points to the object read earlier; a concurrent change aborts the transaction. An annotated tag backup retains the tag object and its message. Local branches are checked after backup and inside Git's deletion transaction. If another tool has moved the branch, deletion stops so you can refresh and retry. Git still enforces current-branch, linked-worktree and unmerged-branch rules; existing reference-transaction hooks continue to run and can veto deletion.

## Branch context-menu operations

- **Merge into Current** merges the selected branch into your current branch.
- **Rebase Current onto Selected** rebases the current branch onto the selected one.
- **Checkout and Rebase** first checks out the target, then rebases in the direction shown; inspect source and destination.
- **Push / Pull with Merge / Pull with Rebase** starts synchronization for the menu target; verify the dialog's branch and remote.
- **Compare with Current** lists commits unique to each side. **Swap** reverses the direction. Read each column's “in this branch, not in the other” heading.

A comparison does not merge code or switch branches. See [synchronization](./sync) and [merging](./conflicts).

## Create and use tags

1. Select the intended commit in Log and choose **New Tag / Create Tag**.
2. Enter a name such as `v1.2.0` and verify the target commit.
3. Enter a message for an annotated tag. Enable Force only when intentionally replacing an existing tag.
4. If pushing after creation, inspect the displayed remote. This entry point uses the first available remote in the list.
5. Check Tags afterward. A failed push may leave a successfully created local tag; the dialog explains this and lets you retry only the push.

Do not recreate a tag to fix a network-only failure. A Git tag does not by itself publish an installer or GitHub Release.

Checking out a tag normally produces a **detached HEAD**. Create a local branch from it before continuing development. Before deleting a tag, check whether the operation targets a local tag or a remote reference.
