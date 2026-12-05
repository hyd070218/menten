@echo off
setlocal
pushd "%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $env:MVS_AZURE_REGION=Read-Host 'Azure Speech region (e.g. eastus)'; $secret=Read-Host 'Azure Speech resource key' -AsSecureString; $env:MVS_AZURE_KEY=[System.Net.NetworkCredential]::new('', $secret).Password; Start-Process -FilePath '.\MicrosoftVoiceStudio.exe'"
if errorlevel 1 pause
popd
