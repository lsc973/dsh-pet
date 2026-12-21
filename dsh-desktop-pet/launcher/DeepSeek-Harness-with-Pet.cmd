@echo off
rem 启动 DeepSeek Harness 并自动带起小栗子桌宠（与开始菜单快捷方式走同一令牌）
setlocal
set "TOKEN=%LOCALAPPDATA%\dsh-desktop-pet\start-dsh-pet.cjs"
if not exist "%TOKEN%" (
  echo 找不到启动器：%TOKEN%
  echo 请先运行 dsh-desktop-pet\start.cjs 或 launcher\setup-autostart.ps1 完成部署。
  pause
  exit /b 1
)
start "" "%LOCALAPPDATA%\dsh-desktop-pet\runtime\electron.exe" "%TOKEN%"
endlocal
