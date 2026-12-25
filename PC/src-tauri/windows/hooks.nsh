!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog 'sc.exe stop ShadowVpnSvc'
  nsExec::ExecToLog 'sc.exe delete ShadowVpnSvc'
  nsExec::ExecToLog 'sc.exe create ShadowVpnSvc binPath= "\"$INSTDIR\shadow-vpn-svc.exe\"" start= auto DisplayName= "Shadow VPN Service"'
  nsExec::ExecToLog 'sc.exe description ShadowVpnSvc "Privileged sing-box tunnel service for Shadow VPN"'
  nsExec::ExecToLog 'sc.exe start ShadowVpnSvc'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToLog 'sc.exe stop ShadowVpnSvc'
  nsExec::ExecToLog 'sc.exe delete ShadowVpnSvc'
!macroend
