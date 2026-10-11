#!/bin/bash
# 发布前/发布后的全套护栏（三份）——一次跑完、日志落 TMPDIR。
#
# 用法：bash tools/sweep_final.sh [演示站隧道地址]
#   需要：已 npm run build；演示站地址默认 http://127.0.0.1:29098（ssh 隧道到演示站 29097）。
# 每条之间 sleep 2：它们各自要起 headless Chrome 与本地桩服务器，连着跑会抢端口。
set -u
BASE="${1:-http://127.0.0.1:29098}"
S="${TMPDIR:-/tmp}/tty-sweep"
mkdir -p "$S"
echo "=== tty 全套护栏 $(date '+%F %T') ==="

echo
echo "--- ① verify_hub141（hub 1.4.1 适配，自包含桩）---"
node tools/verify_hub141.mjs > "$S/hub141.log" 2>&1
echo "exit=$?；$(grep -E 'PASS|FAIL' "$S/hub141.log" | tail -1)"
grep -E '^FAIL' "$S/hub141.log" | head -6
sleep 2

echo
echo "--- ② verify_visibility（后台标签页策略，自包含桩）---"
node tools/verify_visibility.mjs > "$S/visibility.log" 2>&1
echo "exit=$?；$(grep -E 'PASS|FAIL' "$S/visibility.log" | tail -1)"
grep -E '^FAIL' "$S/visibility.log" | head -6
sleep 2

echo
echo "--- ③ verify_session（会话行为，对 $BASE）---"
node tools/verify_session.mjs "$BASE" > "$S/session.log" 2>&1
echo "exit=$?；$(grep -E 'PASS|FAIL' "$S/session.log" | tail -1)"
grep -E '^FAIL' "$S/session.log" | head -6

echo
echo "=== 日志在 $S（hub141.log / visibility.log / session.log）==="
