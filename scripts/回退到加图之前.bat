@echo off
chcp 65001 >nul
title 回退到「加图之前」
echo.
echo   即将把服务器回退到「加图片功能之前」的版本（before-images）。
echo   回退后网站会自动重新构建并重启，约 1~2 分钟。
echo.
set /p ANSWER=确认回退请输入 Y 回车：
if /i not "%ANSWER%"=="Y" goto cancel
echo.
echo 正在回退...
ssh qx "bash /opt/muzi/rollback.sh before-images"
if errorlevel 1 goto failed
echo.
echo   已回退完成。请打开 https://zxy79.me 确认。
echo   想到回到新版本，双击「更新服务器.bat」即可。
echo.
pause
exit /b 0

:cancel
echo 已取消，没有做任何改动。
pause
exit /b 0

:failed
echo.
echo   回退失败，请把上面的信息发给木子。
pause
exit /b 1