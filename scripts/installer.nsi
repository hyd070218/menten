; 声序 Windows 安装程序（NSIS 3，Unicode）。由 scripts/build-installer.mjs 调用：
;   makensis -DVERSION=x.y.z -DSRC=<便携版目录> -DOUT=<输出 exe> -DROOT=<仓库根目录> scripts/installer.nsi
; 默认按“当前用户”安装到 %LOCALAPPDATA%\Programs\MicrosoftVoiceStudio，无需管理员权限：
; 程序把稿件和缓存保存在 EXE 旁的 UserData 文件夹，这个位置必须可写。
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user
ManifestDPIAware true

!define APPNAME "声序"
!define FULLNAME "声序 · 听力与朗读配音工作台"
!define EXENAME "MicrosoftVoiceStudio.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MicrosoftVoiceStudio"
!define REGKEY "Software\MicrosoftVoiceStudio"

Name "${FULLNAME}"
Caption "${FULLNAME} ${VERSION} 安装"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\MicrosoftVoiceStudio"
InstallDirRegKey HKCU "${REGKEY}" "InstallDir"
BrandingText "${APPNAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${FULLNAME}"
VIAddVersionKey /LANG=2052 "FileDescription" "${FULLNAME} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "AGPL-3.0"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"

Var DesktopCheck
Var StartMenuCheck
Var WantDesktop
Var WantStartMenu
!define MUI_ICON "${ROOT}\assets\icons\app.ico"
!define MUI_UNICON "${ROOT}\assets\icons\app.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "将安装 ${FULLNAME} ${VERSION}。$\r$\n$\r$\n用微软自然声音为英语听力对话和朗读稿配音，导出 MP3 / WAV。$\r$\n$\r$\n接下来可以自己选择安装位置，以及是否在桌面和开始菜单创建快捷方式。不需要管理员权限。$\r$\n$\r$\n如果已安装旧版本，请先关闭正在运行的声序，再继续；稿件与设置（UserData）会保留。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动声序"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "查看使用说明"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${ROOT}\LICENSE"
; 1. 选择安装位置（可以改到任意有写入权限的文件夹，例如 D:\声序）
!define MUI_PAGE_HEADER_TEXT "选择安装位置"
!define MUI_PAGE_HEADER_SUBTEXT "选择要把声序安装到哪个文件夹。"
!define MUI_DIRECTORYPAGE_TEXT_TOP "安装程序会把声序安装到下面的文件夹。要装到其他磁盘或文件夹（例如 D:\声序），请点“浏览”选择，或直接修改路径。$\r$\n$\r$\n稿件和设置保存在安装文件夹里的 UserData 中，所以请选择有写入权限的位置（不建议选 C:\Program Files）。"
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "安装文件夹"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckInstallDir
!insertmacro MUI_PAGE_DIRECTORY
; 2. 附加选项：是否创建桌面 / 开始菜单快捷方式
Page custom OptionsPage OptionsPageLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "声序" SecMain
  SetOutPath "$INSTDIR"
  ; 程序正在运行时 EXE 无法覆盖：先试着删掉它，失败就提示关闭后重试。
  retry:
  ClearErrors
  IfFileExists "$INSTDIR\${EXENAME}" 0 +5
    Delete "$INSTDIR\${EXENAME}"
    IfErrors 0 +3
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "声序正在运行，请先关闭它的窗口，然后点“重试”。" IDRETRY retry
      Abort
  ; 升级时清掉旧版本的程序文件，UserData 不动。
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\runtime"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 快捷方式按用户在“附加选项”页的选择创建；重新安装时先清掉旧的，取消勾选就不会留下。
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  ${If} $WantStartMenu == ${BST_CHECKED}
    CreateDirectory "$SMPROGRAMS\${APPNAME}"
    CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
    CreateShortcut "$SMPROGRAMS\${APPNAME}\卸载声序.lnk" "$INSTDIR\Uninstall.exe"
  ${EndIf}
  ${If} $WantDesktop == ${BST_CHECKED}
    CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  ${EndIf}

  WriteRegStr HKCU "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${FULLNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "声序"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXENAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K /G=0" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" $0
SectionEnd

Function .onInit
  StrCpy $WantDesktop ${BST_CHECKED}
  StrCpy $WantStartMenu ${BST_CHECKED}
  ; 命令行静默安装可用 /NODESKTOP 不建桌面快捷方式，例如：Setup.exe /S /NODESKTOP /D=D:\声序
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NODESKTOP" $1
  ${IfNot} ${Errors}
    StrCpy $WantDesktop ${BST_UNCHECKED}
  ${EndIf}
FunctionEnd

; 离开“安装位置”页时检查这个文件夹能不能写入（Program Files 等受保护的位置不行），不行就提示换一个。
Function CheckInstallDir
  StrCpy $2 0
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    StrCpy $2 1
  ${EndIf}
  ClearErrors
  CreateDirectory "$INSTDIR"
  FileOpen $0 "$INSTDIR\.mvs-write-test" w
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法写入这个文件夹：$\r$\n$INSTDIR$\r$\n$\r$\n声序会把稿件保存在安装文件夹里，请换一个有写入权限的位置，例如 D:\声序，或使用默认位置。"
    ${If} $2 == 1
      RMDir "$INSTDIR"
    ${EndIf}
    Abort
  ${EndIf}
  FileClose $0
  Delete "$INSTDIR\.mvs-write-test"
  ${If} $2 == 1
    RMDir "$INSTDIR"
  ${EndIf}
FunctionEnd

Function OptionsPage
  !insertmacro MUI_HEADER_TEXT "附加选项" "选择是否创建快捷方式，然后点“安装”。"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 12u "将安装到："
  Pop $0
  ${NSD_CreateText} 0 13u 100% 13u "$INSTDIR"
  Pop $0
  SendMessage $0 ${EM_SETREADONLY} 1 0
  ${NSD_CreateLabel} 0 32u 100% 10u "（要换位置请点“上一步”。）"
  Pop $0
  ${NSD_CreateGroupBox} 0 50u 100% 52u "快捷方式"
  Pop $0
  ${NSD_CreateCheckbox} 10u 64u 90% 12u "在桌面创建“声序”快捷方式"
  Pop $DesktopCheck
  ${NSD_SetState} $DesktopCheck $WantDesktop
  ${NSD_CreateCheckbox} 10u 82u 90% 12u "在开始菜单创建“声序”快捷方式"
  Pop $StartMenuCheck
  ${NSD_SetState} $StartMenuCheck $WantStartMenu
  nsDialogs::Show
FunctionEnd

Function OptionsPageLeave
  ${NSD_GetState} $DesktopCheck $WantDesktop
  ${NSD_GetState} $StartMenuCheck $WantStartMenu
FunctionEnd

Section "Uninstall"
  ClearErrors
  Delete "$INSTDIR\${EXENAME}"
  IfErrors 0 +3
    MessageBox MB_OK|MB_ICONEXCLAMATION "声序正在运行，请先关闭它的窗口，再重新卸载。"
    Abort
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\SOURCE_AND_REDISTRIBUTION_NOTICE.txt"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.md"
  Delete "$INSTDIR\Start-Azure.cmd"
  Delete "$INSTDIR\绿色版使用说明.txt"
  Delete "$INSTDIR\Uninstall.exe"
  ; 稿件、素材和设置默认保留，避免误删。
  IfFileExists "$INSTDIR\UserData\*.*" 0 keepdone
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "是否同时删除你的稿件、上传的素材和设置（UserData 文件夹）？$\r$\n$\r$\n选“否”会保留它们，重新安装后可以继续使用。" /SD IDNO IDNO keepdone
    RMDir /r "$INSTDIR\UserData"
  keepdone:
  RMDir "$INSTDIR"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "${REGKEY}"
SectionEnd
