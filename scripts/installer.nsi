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
!define MUI_ICON "${ROOT}\assets\icons\app.ico"
!define MUI_UNICON "${ROOT}\assets\icons\app.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "将安装 ${FULLNAME} ${VERSION}。$\r$\n$\r$\n用微软自然声音为英语听力对话和朗读稿配音，导出 MP3 / WAV。$\r$\n$\r$\n默认安装到当前用户目录，不需要管理员权限。如果已安装旧版本，请先关闭正在运行的声序，再继续；稿件与设置（UserData）会保留。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动声序"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "查看使用说明"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${ROOT}\LICENSE"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "!声序（必需）" SecMain
  SectionIn RO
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

  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\卸载声序.lnk" "$INSTDIR\Uninstall.exe"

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

Section "桌面快捷方式" SecDesktop
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "程序本体、内置语音引擎、离线朗读和提示音 / 配乐素材库。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "在桌面创建“声序”快捷方式。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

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
