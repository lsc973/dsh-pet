# 让“启动 DeepSeek Harness”时自动带起小栗子。
#
# 原理：把 Windows 上所有指向 DeepSeek Harness.exe 的快捷方式换成 DSH 自带 Electron 运行时的
# “启动器令牌”快捷方式。令牌是一个纯 Node 脚本：先拉起小栗子，再原样启动 DSH 客户端，
# 因此单实例、任务栏固定、开始菜单搜索都会经过它。
#
# 用法：
#   pwsh -File setup-autostart.ps1            # 启用（改写快捷方式 + 启动时动作）
#   pwsh -File setup-autostart.ps1 -Disable   # 停用（恢复原始快捷方式）
#   pwsh -File setup-autostart.ps1 -Status    # 只查看当前状态
param(
  [switch]$Disable,
  [switch]$Status
)

$ErrorActionPreference = 'Stop'

$petDir = Join-Path $env:LOCALAPPDATA 'dsh-desktop-pet'
$petConfig = Join-Path $petDir 'dsh-pet-config.json'
$logFile = Join-Path $petDir 'dsh-launcher-setup.log'
$backupDir = Join-Path $petDir 'launcher-backup'
$tokenSource = Join-Path $PSScriptRoot 'start-dsh-pet.cjs'
$tokenFile = Join-Path $petDir 'start-dsh-pet.cjs'
$electron = Join-Path $petDir 'runtime\electron.exe'
$petSource = Split-Path $PSScriptRoot -Parent

$shell = New-Object -ComObject WScript.Shell

function Log($msg) {
  $line = '{0} {1}' -f (Get-Date).ToString('o'), $msg
  Write-Output $msg
  try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch { }
}

function Find-DshExe {
  $candidates = @()
  $startMenu = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'
  $userStart = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  foreach ($root in @($startMenu, $userStart)) {
    if (Test-Path $root) {
      Get-ChildItem $root -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
        try {
          $sc = $shell.CreateShortcut($_.FullName)
          if ($sc.TargetPath -like '*DeepSeek Harness.exe') { $candidates += $sc.TargetPath }
        } catch { }
      }
    }
  }
  $candidates += Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'
  foreach ($c in $candidates) { if (Test-Path $c) { return (Resolve-Path $c).Path } }
  return $null
}

function Get-TargetLinks {
  $roots = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Recent\AutomaticDestinations')
  )
  $links = @()
  foreach ($root in $roots) {
    if (-not (Test-Path $root)) { continue }
    Get-ChildItem $root -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        $sc = $shell.CreateShortcut($_.FullName)
        if ($sc.TargetPath -like '*DeepSeek Harness.exe' -and $sc.TargetPath -notlike '*electron.exe') {
          $links += $_
        }
      } catch { }
    }
  }
  return $links
}

$realExe = Find-DshExe
if (-not $realExe) { throw '找不到 DeepSeek Harness.exe' }
Log ('DSH 主程序：' + $realExe)

if ($Status) {
  $links = Get-TargetLinks
  Log ('当前指向 DSH 的快捷方式：{0} 个' -f $links.Count)
  $links | ForEach-Object { Log ('  ' + $_.FullName) }
  $cfg = '{"autostart":true}'
  if (Test-Path $petConfig) { $cfg = Get-Content $petConfig -Raw }
  Log ('小栗子自启配置：' + $cfg)
  return
}

if ($Disable) {
  if (Test-Path $petDir) {
    New-Item -ItemType Directory -Force -Path $petDir | Out-Null
    '{ "autostart": false }' | Set-Content -Path $petConfig -Encoding UTF8
    Log '已关闭小栗子自启动作（快捷方式仍然经过令牌，但不再拉起小栗子）。'
  }
  # 恢复原始快捷方式
  if (Test-Path $backupDir) {
    Get-ChildItem $backupDir -Filter '*.lnk' -Recurse | ForEach-Object {
      $rel = $_.FullName.Substring($backupDir.Length).TrimStart('\')
      $orig = Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu') $rel
      if (-not (Test-Path (Split-Path $orig))) { New-Item -ItemType Directory -Force -Path (Split-Path $orig) | Out-Null }
      Copy-Item $_.FullName $orig -Force
      Log ('已恢复快捷方式：' + $orig)
    }
  }
  return
}

# ── 启用 ────────────────────────────────────────────────────────────────
if (-not (Test-Path $electron)) { throw "小栗子运行时缺失：$electron（先运行 dsh-desktop-pet\start.cjs 完成部署）" }

# 1) 生成令牌脚本（把真实 exe 与目录写死，快捷方式只指向运行时 + 脚本）
$token = Get-Content $tokenSource -Raw
$token = $token.Replace('@@REAL_EXE@@', $realExe.Replace('\', '\\')).Replace('@@PET_DIR@@', $petDir.Replace('\', '\\')).Replace('@@PET_CONFIG@@', $petConfig.Replace('\', '\\')).Replace('@@PET_SOURCE@@', $petSource.Replace('\', '\\'))
Set-Content -Path $tokenFile -Value $token -Encoding UTF8
Log ('已写入令牌脚本：' + $tokenFile)

# 2) 自启开关
New-Item -ItemType Directory -Force -Path $petDir | Out-Null
'{ "autostart": true }' | Set-Content -Path $petConfig -Encoding UTF8


# 桌面快捷方式同样接入（原始文件一并备份）
$electronPath = Join-Path $petDir 'runtime\electron.exe'
$desktop = [Environment]::GetFolderPath('Desktop')
$desktopLink = Join-Path $desktop 'DeepSeek Harness.lnk'
if (Test-Path $desktopLink) {
  $dsc = $shell.CreateShortcut($desktopLink)
  if ($dsc.TargetPath -like '*DeepSeek Harness.exe') {
    $backupDesk = Join-Path $backupDir 'Desktop'
    New-Item -ItemType Directory -Force -Path $backupDesk | Out-Null
    Copy-Item $desktopLink (Join-Path $backupDesk 'DeepSeek Harness.lnk') -Force
    $dsc.TargetPath = $electronPath
    $dsc.Arguments = '"' + $tokenFile + '"'
    $dsc.WorkingDirectory = $petDir
    $dsc.IconLocation = $realExe + ',0'
    $dsc.Save()
    Log ('已接入启动器（桌面）：' + $desktopLink)
  }
}
# 3) 改写快捷方式（原始文件备份到 launcher-backup）
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$links = Get-TargetLinks
foreach ($link in $links) {
  $sc = $shell.CreateShortcut($link.FullName)
  $backup = Join-Path $backupDir ($link.FullName.Substring(($env:APPDATA.Length)) )
  if (-not (Test-Path (Split-Path $backup))) { New-Item -ItemType Directory -Force -Path (Split-Path $backup) | Out-Null }
  if (-not (Test-Path $backup)) { Copy-Item $link.FullName $backup -Force }
  $sc.TargetPath = $electron
  $sc.Arguments = '"' + $tokenFile + '"'
  $sc.WorkingDirectory = $petDir
  $sc.IconLocation = $realExe + ',0'
  $sc.Save()
  Log ('已接入启动器：' + $link.FullName)
}

# 4) 登录时自动打开：DSH 与桌宠一起（顺带覆盖“开启电脑即有小栗子”）
$startupDir = [Environment]::GetFolderPath('Startup')
$startupLink = Join-Path $startupDir 'DeepSeek Harness with 小栗子.lnk'
$startSc = $shell.CreateShortcut($startupLink)
$startSc.TargetPath = $electron
$startSc.Arguments = '"' + $tokenFile + '"'
$startSc.WorkingDirectory = $petDir
$startSc.IconLocation = $realExe + ',0'
$startSc.Description = '启动 DeepSeek Harness 并带起小栗子桌宠'
$startSc.Save()
Log ('已创建启动项：' + $startupLink)
Log '完成。下次从任务栏/开始菜单/桌面打开 DeepSeek Harness 时，小栗子会一起出现。'
