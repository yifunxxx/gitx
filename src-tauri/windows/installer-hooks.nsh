; Custom NSIS hooks for gitx Windows setup.
; PREINSTALL runs before Tauri's CheckIfAppIsRunning, so we can close the app
; without prompting the user, then the built-in check finds nothing left.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Closing running gitx processes if any..."
  ; /F force, /T kill child tree (covers gitx-helper sidecar launched by the app)
  nsExec::ExecToLog 'taskkill /F /IM gitx.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM gitx-helper.exe /T'
  Pop $0
  ; Brief wait so file locks on gitx.exe / helper are released before copy.
  Sleep 800
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Closing running gitx processes before uninstall..."
  nsExec::ExecToLog 'taskkill /F /IM gitx.exe /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM gitx-helper.exe /T'
  Pop $0
  Sleep 800
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Refresh Windows shell icon cache so desktop/start shortcuts pick up the new
  ; gitx.exe embedded icon immediately (avoids stale Tauri-default icons).
  DetailPrint "Refreshing shell icon cache..."
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
