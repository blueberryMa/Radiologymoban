# 手工组装 Windows 便携版（不依赖 electron-builder，避开 winCodeSign 符号链接权限问题）
# 用法：先执行 `npm run build` 生成 dist，再运行本脚本。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$appName = '影像诊断报告系统'
$outRoot = Join-Path $root 'release'
$outDir = Join-Path $outRoot $appName

Write-Host '[1/6] 清理旧的便携版目录…'
if (Test-Path $outDir) { Remove-Item $outDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

Write-Host '[2/6] 复制 Electron 运行时…'
$electronDist = Join-Path $root 'node_modules/electron/dist'
Copy-Item (Join-Path $electronDist '*') $outDir -Recurse -Force

Write-Host '[3/6] 移除默认示例应用…'
$defaultApp = Join-Path $outDir 'resources/default_app.asar'
if (Test-Path $defaultApp) { Remove-Item $defaultApp -Force }

Write-Host '[4/6] 放入本应用（dist + electron 主进程）…'
$appDir = Join-Path $outDir 'resources/app'
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item (Join-Path $root 'dist') $appDir -Recurse -Force
Copy-Item (Join-Path $root 'electron') $appDir -Recurse -Force

# 最小 package.json（指向 Electron 主进程入口）
$pkg = @{
  name    = 'radiology-report-system'
  version = '1.0.0'
  author  = '小马医'
  main    = 'electron/main.cjs'
} | ConvertTo-Json
Set-Content -Path (Join-Path $appDir 'package.json') -Value $pkg -Encoding UTF8

Write-Host '[5/6] 放置模板文件（CT / DR / MR）…'
# 供主进程读取：resources/templates/<CATEGORY>.xml
Copy-Item (Join-Path $root 'public/templates') (Join-Path $outDir 'resources/templates') -Recurse -Force

Write-Host '[6/6] 重命名主程序为中文名…'
$srcExe = Join-Path $outDir 'electron.exe'
$dstExe = Join-Path $outDir ($appName + '.exe')
if (Test-Path $srcExe) { Rename-Item $srcExe ($appName + '.exe') -Force }

# 生成一个中文启动快捷说明
$readme = @"
影像诊断报告系统（便携版）  作者：小马医

使用方法：
1. 将整个「$appName」文件夹拷贝到目标电脑（任意位置，U盘亦可）。
2. 双击文件夹内的「$appName.exe」即可运行。
3. 无需安装 Python / Node，无需联网，完全离线可用。

模板文件：resources/templates/ 下的 CT.xml / DR.xml / MR.xml，分别对应软件里的
CT/DR/MR 三个大类。要更新某个大类的模板，用同样格式的 XML 文件直接覆盖对应文件，
重启软件即可生效；新增大类目前需要改代码，暂不支持自由增删。
"@
Set-Content -Path (Join-Path $outDir '使用说明.txt') -Value $readme -Encoding UTF8

Write-Host '[7/9] 瘦身：删除多余语言包与许可证文件…'
$localesDir = Join-Path $outDir 'locales'
if (Test-Path $localesDir) {
  Get-ChildItem $localesDir -File | Where-Object { $_.Name -notin @('zh-CN.pak', 'en-US.pak') } | Remove-Item -Force
}
Remove-Item (Join-Path $outDir 'LICENSES.chromium.html') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $outDir 'LICENSE') -Force -ErrorAction SilentlyContinue

Write-Host '[8/9] 用 7-Zip 极限压缩并按 55MB 分卷（每份 < 60MB）…'
$sevenZa = Join-Path $root 'node_modules/7zip-bin/win/x64/7za.exe'
Push-Location $outRoot
try {
  Remove-Item ($appName + '.7z.*') -Force -ErrorAction SilentlyContinue
  & $sevenZa a -t7z -mx=9 -mmt=on -v55m ($appName + '.7z') $appName | Out-Null
} finally {
  Pop-Location
}

Write-Host '[9/9] 放入解压助手 7za.exe 与 解压.bat…'
Copy-Item $sevenZa (Join-Path $outRoot '7za.exe') -Force
$bat = "@echo off`r`nchcp 936 >nul`r`ncd /d %~dp0`r`n7za.exe x `"$appName.7z.001`" -y`r`nif errorlevel 1 (echo 解压失败，请确认所有 .7z.0xx 分卷与本文件在同一目录。& pause & exit)`r`necho.`r`necho 解压完成！进入「$appName」文件夹，双击 $appName.exe 即可运行。`r`npause`r`n"
$gbk = [System.Text.Encoding]::GetEncoding(936)
[System.IO.File]::WriteAllText((Join-Path $outRoot '解压.bat'), $bat, $gbk)

Write-Host '[10/10] 生成医院系统可上传的 .zip 分卷（每份 < 60MB）…'
$zip1 = Join-Path $outRoot '上传_1of2.zip'
$zip2 = Join-Path $outRoot '上传_2of2.zip'
Remove-Item $zip1, $zip2 -Force -ErrorAction SilentlyContinue
& $sevenZa a -tzip -mx=0 $zip1 (Join-Path $outRoot ($appName + '.7z.001')) | Out-Null
& $sevenZa a -tzip -mx=0 $zip2 (Join-Path $outRoot '7za.exe') (Join-Path $outRoot '解压.bat') (Join-Path $outRoot '使用说明.txt') (Join-Path $outRoot ($appName + '.7z.002')) | Out-Null

Write-Host ''
Write-Host ('完成！便携版目录: ' + $outDir)
Write-Host ('主程序: ' + $dstExe)
Write-Host ('上传包: ' + $zip1 + ' + ' + $zip2)
Write-Host '发送时把两个 .zip 文件一起发给对方；对方分别解压后把文件放同一目录，双击「解压.bat」即可。'
