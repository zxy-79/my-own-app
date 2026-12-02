# 把手机导出到「木子同步」文件夹的 JSON 导入本机数据库。
# 用法：双击桌面「同步手机记录.bat」，或在终端执行
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sync-mobile.ps1
param(
  [string]$SyncDir = $env:MUZI_SYNC_DIR,
  [string]$BaseUrl = ("http://127.0.0.1:" + $(if ($env:MUZI_PORT) { $env:MUZI_PORT } else { "4317" }))
)

$ErrorActionPreference = "Stop"

function Resolve-SyncDir {
  if ($SyncDir) { return $SyncDir }
  $candidates = @(
    (Join-Path $env:OneDrive "木子同步"),
    (Join-Path $env:USERPROFILE "OneDrive\木子同步"),
    (Join-Path $env:USERPROFILE "Desktop\木子同步")
  )
  foreach ($path in $candidates) {
    if ($path -and (Test-Path -LiteralPath $path)) { return $path }
  }
  return $candidates[0]
}

$dir = Resolve-SyncDir
Write-Host "同步目录：$dir"
if (-not (Test-Path -LiteralPath $dir)) {
  Write-Host "[跳过] 还没有这个文件夹。请在手机的 OneDrive 里建一个「木子同步」文件夹，把导出的 JSON 存进去。"
  Write-Host "       也可以先把文件放到：$dir"
  Start-Sleep -Seconds 2
  exit 0
}

# 先确认本机服务在跑
try {
  $health = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 6
  if ($health.data.status -ne "ok") { throw "服务状态异常" }
} catch {
  Write-Host "[错误] 木子工作台没有在运行，请先双击桌面上的「启动木子工作台.bat」。"
  Write-Host "       $($_.Exception.Message)"
  exit 1
}

$files = Get-ChildItem -LiteralPath $dir -Filter "muzi-*.json" -File -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "已导入" } |
  Sort-Object LastWriteTime

if (-not $files) {
  Write-Host "没有找到待导入的 muzi-*.json 文件。"
  exit 0
}

$archiveRoot = Join-Path $dir ("已导入\" + (Get-Date -Format "yyyy-MM"))
$ok = 0
$failed = 0

foreach ($file in $files) {
  try {
    $json = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $result = Invoke-RestMethod -Uri "$BaseUrl/api/import/mobile" -Method Post `
      -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 30
    New-Item -ItemType Directory -Force -Path $archiveRoot | Out-Null
    Move-Item -LiteralPath $file.FullName -Destination (Join-Path $archiveRoot $file.Name) -Force
    Write-Host ("[成功] {0}  计划 {1} 条 / 进度 {2} 条" -f $file.Name, $result.data.plans, $result.data.entries)
    $ok += 1
  } catch {
    Write-Host ("[失败] {0}  {1}" -f $file.Name, $_.Exception.Message)
    $failed += 1
  }
}

Write-Host ""
Write-Host ("完成：成功 {0} 个，失败 {1} 个。文件已移到 {2}" -f $ok, $failed, $archiveRoot)
if ($failed -gt 0) { exit 1 }
