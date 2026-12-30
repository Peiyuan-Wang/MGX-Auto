#!/bin/sh
# Keep Node local to this process, even on a workstation using nvm or Homebrew.
set -eu
unset CDPATH NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE NODE_V8_COVERAGE NODE_REDIRECT_WARNINGS
unset NODE_DEBUG NODE_DEBUG_NATIVE NODE_ICU_DATA NODE_REPL_HISTORY NODE_INSPECT_RESUME_ON_START
unset NODE_CHANNEL_FD NODE_CHANNEL_SERIALIZATION_MODE
case "$0" in
  */*) root=${0%/*} ;;
  *) root=. ;;
esac
cd -P -- "${root:-/}"
if [ -x /usr/bin/uname ]; then uname_bin=/usr/bin/uname; else uname_bin=/bin/uname; fi
case "$("$uname_bin" -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) printf '%s\n' '请使用与当前系统对应的免安装包。' >&2; exit 1 ;;
esac
case "$("$uname_bin" -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) printf '%s\n' '免安装版支持 x64 和 ARM64。可用浏览器打开 MGX-Auto-0.15.1.html 离线分析。' >&2; exit 1 ;;
esac
program="$PWD/runtime/$os-$arch/node"
if [ ! -x "$program" ] || [ ! -f "$PWD/service/server.mjs" ]; then
  printf '%s\n' '缺少可用的包内运行文件。请将对应系统的 ZIP 完整解压到个人文件夹，保留 runtime 和 service。' >&2
  exit 1
fi
case "${1-}" in --no-open) mode=--no-open ;; *) mode=--open ;; esac
exec "$program" --no-global-search-paths "$PWD/service/server.mjs" "$mode"
