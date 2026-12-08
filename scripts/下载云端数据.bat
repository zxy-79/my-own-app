@echo off
chcp 65001 >nul
setlocal EnableExtensions
title 下载云端数据

set "DEST=%USERPROFILE%\Desktop\木子备份"
if not exist "%DEST%" mkdir "%DEST%"
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmm"') do set "STAMP=%%i"
set "DBFILE=%DEST%\app-%STAMP%.sqlite"
set "IMGFILE=%DEST%\images-%STAMP%.tgz"

echo [1/4] 暂停云端服务（约 2 秒）...
ssh qx "systemctl stop muzi"
if errorlevel 1 goto fail

echo [2/4] 下载数据库：app-%STAMP%.sqlite
scp qx:/opt/muzi-data/data/app.sqlite "%DBFILE%"

echo [3/4] 打包并下载图片...
ssh qx "if [ -d /opt/muzi-data/uploads ]; then tar czf /tmp/muzi-uploads.tgz -C /opt/muzi-data uploads; else touch /tmp/muzi-uploads.tgz; fi"
scp qx:/tmp/muzi-uploads.tgz "%IMGFILE%"
ssh qx "rm -f /tmp/muzi-uploads.tgz" 2>nul

echo [4/4] 恢复云端服务...
ssh qx "systemctl start muzi"

if not exist "%DBFILE%" goto fail
echo.
for %%F in ("%DBFILE%") do echo 数据库：%%~nxF  %%~zF 字节
if exist "%IMGFILE%" for %%F in ("%IMGFILE%") do echo 图片包：%%~nxF  %%~zF 字节
echo 位置：%DEST%
echo.
echo 提示：图片包是 .tgz 压缩包，恢复时用 7-Zip 等工具解压即可。
echo.
pause
exit /b 0

:fail
echo.
echo 出错了：请确认本机能执行 ssh qx 并免密登录。
ssh qx "systemctl start muzi" >nul 2>nul
pause
exit /b 1
