#!/usr/bin/env bash
# 回退到指定版本（tag 或分支）并重新构建、重启服务。
# 用法：bash /opt/muzi/rollback.sh before-images
set -e
cd /opt/muzi
TARGET="${1:?用法: rollback.sh <tag 或分支>}"
echo "== 1/4 拉取最新版本信息 =="
git fetch --tags --force
echo "== 2/4 切换到 $TARGET =="
git checkout -f "$TARGET"
echo "== 3/4 重新构建 =="
npm run build >/tmp/rollback-build.log 2>&1 || { tail -20 /tmp/rollback-build.log; exit 1; }
echo "== 4/4 重启服务 =="
systemctl restart muzi
sleep 2
systemctl is-active muzi
echo "当前运行版本：$(git log --oneline -1)"
echo "提示：恢复到最新请运行 update.sh（或双击「更新服务器.bat」）"
