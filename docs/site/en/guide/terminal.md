# Terminal, console & jobs

## Integrated terminal

Click the **Terminal** tool icon or press `Ctrl+backtick` to toggle it. Open a folder first, then use **+** to create a session or the adjacent menu to choose a shell. Windows offers PowerShell and Command Prompt. This is a real shell that executes commands in its working directory.

1. Check the session's **Started in** directory.
2. Enter a command and press Enter.
3. Click a session tab to switch terminals. Hiding the panel retains sessions; click the close icon on a tab to stop that session.
4. Use **Open in Terminal** from a File directory's context menu to start in that directory.

Up to 16 sessions can remain open. After switching projects, do not infer an existing shell's directory from the new project name. Check it before running commands. Terminal scrollback is bounded, not unlimited log storage.

Resizing the panel keeps the display and shell at the same column and row counts. Very large windows use up to 500 columns and 300 rows; smaller layouts fit again when resized. Switching sessions at the same size does not request another shell resize.

Very long input can exceed the terminal's visible height. In tests with Windows PowerShell 5.1 and PSReadLine 2.0.0, the line editor's redraws left earlier input fragments in scrollback, including text copied with Select All. That test text was sent only once and was never executed with Enter. You can enlarge the bottom panel before entering text; long scripts are better written and saved in the file editor before running them. GitX preserves shell output without automatically deduplicating it or changing your PowerShell modules.

| Operation | Method |
| --- | --- |
| Copy a selection | `Ctrl+Shift+C` or Copy in the terminal menu |
| Paste | `Ctrl+Shift+V` or Paste; inspect commands before executing them |
| Interrupt a command | With no selection, `Ctrl+C` reaches the shell; with a selection, it copies the selected text |
| Select all or clear | Context menu → Select All / Clear |
| Close | Close terminal and stop its process |

Press `Shift+F10` or the menu key in terminal input to open the context menu. When a session tab has focus, use Left / Right to switch tabs or Home / End to reach the first or last tab. Holding a shortcut does not repeat copy, paste, or menu actions; extra modifiers such as Alt do not trigger those shortcuts.

If sending input fails partway through, GitX disables that session's input, discards queued text, and requests session closure so a queued Enter cannot execute incomplete input. Output and the error remain available. Check the original operation's actual outcome, then open a new terminal to continue. Input is never retried automatically.

After clicking Close, the tab shows “closing…” and retains its output with input disabled until closure is confirmed. If it shows “close failed”, click Close again to retry that session. Switching to another terminal preserves the original session's error and retry control.

Startup, transport, or clipboard failures mark the affected terminal tab. Select that tab to see the reason; other terminals keep their own status. Creating a terminal preserves the original session's errors, and retrying copy or paste clears only its clipboard error.

Desktop copy, cut, and paste use the system text clipboard without a browser clipboard permission prompt. The clipboard is accessed only when you perform these actions. The file editor and commands that copy paths, branch names, or commit hashes use the same approach. The web preview still follows browser permission requirements.

The web demonstration backend does not provide an interactive terminal. Use the desktop app.

## Console

Open **Git → Console** to view Git output, errors, and operation messages. It is not an interactive shell; selecting text there does not execute it. Inspect the entry for the relevant failed operation when troubleshooting authentication, hooks, paths, or Git errors.

Review paths, repository addresses, and personal information before sharing logs. Console retention is bounded; save needed logs separately for long-term records.

## Background jobs

Click the **Background processes** icon at the far right of the status bar to inspect unfinished operations. Clone, Fetch, Push, comparisons, updates, and file reads may appear here. Completed tasks are removed. For completed operation messages, open **Notifications** using the bell at the top right. Notifications identify operations with a short heading and a description, such as a commit subject and short hash or a stash name.

- Details show a phase message, progress, or **Running…**. Writes to the same repository may be waiting for another operation to finish.
- Opening the queue checks running processes. If reading fails, known tasks remain visible with a warning that the list may be incomplete. Click **Retry** to read it again. The status bar also flags the failure; it does not confirm that no tasks are running.
- **Cancel**, when available, requests cancellation. The queue shows **Cancelling…** and disables the button until task completion is confirmed. Closing and reopening the queue preserves that state.
- A failed cancellation request reports an error and allows retry. Cancellation does not automatically roll back every effect. When a task fails, inspect its error notification and Console, and verify the actual state before retrying.

Writes to one repository may wait in sequence. Repeated clicking does not speed them up, and changing tabs does not cancel them. Operations such as creating tags or committing may finish their local stage before a remote stage fails. Follow the relevant feature's recovery instructions.
