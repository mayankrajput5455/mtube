# MTUBE

A high-fidelity YouTube downloader with an Apple-inspired, photography-first interface. Pick a resolution; MTUBE downloads the best video stream and the best audio stream separately, then muxes them into one complete file. No silent videos. No downgraded sound.

## Requirements

- Node.js 18+
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) on `PATH`
- [FFmpeg](https://ffmpeg.org) on `PATH`

Check the local engine:

```powershell
yt-dlp --version
ffmpeg -version
```

## Run

```powershell
npm install
npm start
```

Open <http://localhost:3000>.

For development with automatic reload:

```powershell
npm run dev
```

## How downloads work

- The server reads video metadata with `yt-dlp --dump-single-json`.
- The UI surfaces only resolutions that actually exist for that video.
- **Maximum fidelity** selects AV1/VP9 video plus the original Opus audio, muxed into WebM without re-encoding.
- **Plays everywhere** selects H.264 video plus AAC audio, muxed into MP4.
- **Audio only** downloads the best available M4A/AAC stream.
- Temporary files are deleted automatically after the download window expires. There is no library or account system.
- Active downloads are limited to two at a time by default.

## Optional environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port. Default `3000`. |
| `YT_DLP_PATH` | Custom path to the `yt-dlp` executable. |
| `YTDLP_COOKIES` | Path to a Netscape-format cookies file for age-restricted or sign-in-checked videos. |
| `YTDLP_PROXY` | Proxy URL passed to yt-dlp. |
| `YTDLP_EXTRACTOR_ARGS` | Extra `--extractor-args` value for yt-dlp. |

Example:

```powershell
$env:YTDLP_COOKIES = "C:\path\to\cookies.txt"
npm start
```

YouTube may occasionally request a sign-in check from a server IP. A cookies file from a browser session you control is the most reliable fix. Never commit it.

## Legal

MTUBE is not affiliated with YouTube or Google. Download only videos you own or have permission to save. Respect YouTube's terms of service and local copyright law.
