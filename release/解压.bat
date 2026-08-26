@echo off
chcp 936 >nul
cd /d %~dp0
7za.exe x "影像诊断报告系统.7z.001" -y
if errorlevel 1 (echo 解压失败，请确认所有 .7z.0xx 分卷与本文件在同一目录。& pause & exit)
echo.
echo 解压完成！进入「影像诊断报告系统」文件夹，双击 影像诊断报告系统.exe 即可运行。
pause
