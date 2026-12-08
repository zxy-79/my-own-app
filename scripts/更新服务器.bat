@echo off
chcp 65001 >nul
title 更新服务器
echo 正在更新服务器上的木子工作台……
echo 大约 30 秒，请勿关闭这个窗口。
echo.
ssh qx "bash /opt/muzi/update.sh"
echo.
pause