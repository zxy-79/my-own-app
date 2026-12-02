@echo off
setlocal EnableExtensions
chcp 65001 >nul
title 木子工作台

rem ============================================================
rem  木子工作台 启动器
rem  用法一：复制到桌面，双击启动。
rem  用法二：放在项目目录中（如 scripts\）直接运行，自动找到项目。
rem  作用：定位项目 -> 检查 Node.js -> 必要时安装依赖 -> 启动服务并打开浏览器
rem ============================================================

rem ---- 1. 定位项目目录 ----
rem 优先：脚本在项目内（scripts\ 或项目根目录）时，直接使用所在项目
set "PROJ="
if exist "%~dp0..\package.json" for %%I in ("%~dp0..") do set "PROJ=%%~fI"
if not defined PROJ if exist "%~dp0package.json" for %%I in ("%~dp0.") do set "PROJ=%%~fI"

rem 其次：在桌面上查找包含 my-own-app 的文件夹（桌面版脚本走这里）
if not defined PROJ for /d %%D in ("%USERPROFILE%\Desktop\*") do if exist "%%D\my-own-app\package.json" set "PROJ=%%D\my-own-app"
if not defined PROJ if exist "%USERPROFILE%\OneDrive\Desktop" for /d %%D in ("%USERPROFILE%\OneDrive\Desktop\*") do if exist "%%D\my-own-app\package.json" set "PROJ=%%D\my-own-app"

rem 最后：原来的固定位置
if not defined PROJ if exist "%USERPROFILE%\Desktop\覃祥的app\my-own-app\package.json" set "PROJ=%USERPROFILE%\Desktop\覃祥的app\my-own-app"

if not defined PROJ (
    echo.
    echo [错误] 没有找到项目目录 my-own-app
    echo        请把本文件放到桌面，或放到项目目录中运行。
    echo.
    pause
    exit /b 1
)

cd /d "%PROJ%"
if errorlevel 1 (
    echo [错误] 无法进入项目目录：%PROJ%
    pause
    exit /b 1
)
echo 项目目录：%PROJ%

rem ---- 2. 检查 Node.js ----
where node >nul 2>nul
if errorlevel 1 (
    echo.
    echo [错误] 没有检测到 Node.js
    echo        请先安装 Node.js 22 或更高版本：https://nodejs.org/
    echo.
    pause
    exit /b 1
)

rem ---- 3. 首次运行时安装依赖（之后不再需要联网）----
if not exist "node_modules\better-sqlite3\build\Release\better_sqlite3.node" (
    echo 首次运行，正在安装依赖，需要联网，大约 1 分钟……
    set "NODE_OPTIONS=--use-system-ca"
    call npm install --no-audit --no-fund
    set "NODE_OPTIONS="
    if errorlevel 1 (
        echo.
        echo [错误] 依赖安装失败，请查看上面的提示信息。
        pause
        exit /b 1
    )
)

rem ---- 4. 启动服务（已启动时会直接复用，只打开浏览器）----
echo 正在启动木子工作台……
call npm run app:start
if errorlevel 1 (
    echo.
    echo [错误] 启动失败，请查看日志：
    echo        %LOCALAPPDATA%\MuziWorkspace\logs\app.log
    pause
    exit /b 1
)

echo.
echo 木子工作台已就绪：http://127.0.0.1:4317
echo 本窗口会在 3 秒后自动关闭，关闭浏览器不会停止服务。
ping -n 4 127.0.0.1 >nul
exit /b 0