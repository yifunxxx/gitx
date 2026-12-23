# Remotes & synchronization

## Configure a remote

Open **Manage Remotes** from the branch dropdown (**Remotes…**) or Find Action. Add a name, usually `origin`, and the repository URL, then save. You can edit or remove existing remotes. **Fetch on add remote** controls whether adding one immediately fetches it. Removing a remote configuration does not delete the server repository.

HTTPS and SSH use Git's authentication environment. For an HTTPS credential prompt, enter the username and password or access token required by the server; choose whether to remember it. Configure SSH keys and host access in your system first. gitx does not provide a complete GitHub account, PR Review, or GitLab MR management center.

## Know which operation you need

| Operation | Purpose | Effect on working files |
| --- | --- | --- |
| Refresh (`Ctrl+R`) | Reload local status | Does not integrate remote code |
| Fetch | Retrieve remote commits and references | Does not automatically merge the current branch |
| Pull / Update Project | Fetch and integrate using a strategy | Can change files, history, or enter a conflict state |
| Push (`Ctrl+Shift+K`) | Send local commits to a remote | Primarily changes remote references |

## Automatic Fetch

Set **Auto-fetch interval** in Settings > Git to 1–1440 minutes and save; 0 disables it. Opening or switching repositories, or changing the interval, starts a full interval. It fetches all remotes of the active repository without merging your branch. A successful manual Fetch restarts the interval.

Hidden windows, an offline system, and running tasks defer it. On resuming, at most one Fetch runs; missed intervals do not accumulate. The bottom-right task queue shows the cancellable background Fetch. A later write to the same repository cancels it and takes priority. An already started Fetch may finish after disabling the setting or changing repositories, but its old result does not populate the current view.

Background Fetch never opens the credential dialog automatically. Use **Fetch now** in its notification to authenticate. Other errors notify after three consecutive failures; inspect Console for details. Each failure streak produces one notification while interval retries continue. Repositories without remotes are skipped.

## Pull a specific branch

1. Open **Pull** and choose the remote and branch.
2. Choose Merge or Rebase according to your project's workflow.
3. Inspect options and the preview, then run the operation. The dialog and status bar show that a pull is in progress, then report the result.
4. Check Log, Changes, and Console. Follow [conflict resolution](./conflicts) if it stops.

| Option | Meaning |
| --- | --- |
| `--rebase` | Replay local commits on top of the remote changes |
| `--ff-only` | Permit only a fast-forward; fail on divergence |
| `--no-ff` | Keep a merge commit even when a fast-forward is possible |
| `--squash` | Collect changes locally; a subsequent commit is usually needed |
| `--no-commit` | Stop before a merge commit; fast-forward cases follow Git's actual behavior |
| `--no-verify` | Skip applicable Git hooks; use only with a specific reason |

Avoid incompatible option combinations. Check the preview and Git's validation messages.

## Update Project

Press `Ctrl+T`. Choose **Merge remote changes**, **Rebase onto remote branch**, or **Reset to remote branch**. Reset removes local commits absent from the remote branch; preserve any history you need first. After you confirm, the dialog closes and the status bar and notification immediately show that the project is updating.

Update Project saves tracked local changes and restores staged and unstaged edits after updating. Untracked files stay in place. If an incoming path would overwrite an untracked file, move it or add it to Git before retrying. If restoring local changes causes conflicts, open **Resolve Conflicts** from the notification. The original changes stay in Stash while you resolve them.

If you select “Do not show options next time,” subsequent updates use Settings. Turn **Show options before update** back on to restore the dialog.

## Preview and push

1. Press `Ctrl+Shift+K`.
2. Select the remote, local branch, and remote branch. If none exists, add a remote name and URL in the dialog.
3. Review the outgoing commits and destination. For a new branch, enable **Set upstream** when appropriate.
4. Choose no tags, all tags, or tags associated with the current commit as needed.
5. Use a normal Push by default. **Force with lease** is for intentionally replacing remote history and can still change history used by collaborators. While a push is running, the button shows that it is pushing and the status bar names the current operation.

Protected-branch settings can prevent force pushes; defaults include main/master. Local tool protection does not replace server-side branch rules.

## Rejected pushes and authentication failures

Read the rejection reason first. If the remote is ahead, Fetch, then Pull/Update to integrate it, resolve conflicts, and retry a normal Push. Authentication errors require checking the URL, permissions, token, or SSH setup. Force pushing does not solve authentication failures.

If committing succeeded but pushing failed, the commit remains locally. Do not commit again just to retry the push. Inspect jobs and Console for network failures; verify the actual result after cancellation before retrying.

## Sync a fork

Add the parent repository as a remote, usually `upstream`, and configure **Fork parent remote** in Settings. Run **Sync Fork with Upstream** through Find Action. It fetches the parent, updates the default branch, and attempts to push to origin, so check the remote in the confirmation. This is a host-independent Git workflow, not a hosting-account authorization feature.
