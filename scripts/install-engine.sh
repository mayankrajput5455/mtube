#!/usr/bin/env bash
# Install the download engine into ./bin so it survives from Render's build
# step into the running service. FFmpeg is preinstalled on Render's native
# runtimes; this script verifies it is available.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$ROOT_DIR/bin"
mkdir -p "$BIN_DIR"

if [ ! -x "$BIN_DIR/yt-dlp" ]; then
  echo "Downloading yt-dlp..."
  curl -fL --retry 3 --retry-delay 2 \
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" \
    -o "$BIN_DIR/yt-dlp"
  chmod +x "$BIN_DIR/yt-dlp"
fi

# The regular release is a Python zipapp. Render ships Python 3, so it should
# run as-is. If it does not, fall back to the self-contained Linux build.
if ! "$BIN_DIR/yt-dlp" --version >/dev/null 2>&1; then
  echo "Python zipapp did not run; downloading the standalone Linux build..."
  case "$(uname -m)" in
    x86_64 | amd64) YTDLP_ASSET="yt-dlp_linux" ;;
    aarch64 | arm64) YTDLP_ASSET="yt-dlp_linux_aarch64" ;;
    *)
      echo "Unsupported CPU architecture: $(uname -m)" >&2
      exit 1
      ;;
  esac
  curl -fL --retry 3 --retry-delay 2 \
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YTDLP_ASSET" \
    -o "$BIN_DIR/yt-dlp"
  chmod +x "$BIN_DIR/yt-dlp"
fi

echo "yt-dlp $("$BIN_DIR/yt-dlp" --version)"

if command -v ffmpeg >/dev/null 2>&1; then
  echo "FFmpeg: $(ffmpeg -version | head -n 1)"
else
  echo "FFmpeg is not on PATH. It is required to merge video and audio." >&2
  exit 1
fi
