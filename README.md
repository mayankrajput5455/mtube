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

## Project layout

```
client/            static front end (index.html, styles.css, app.js, assets/)
server/server.js   Express API and download engine
scripts/           build-time engine installer
downloads/         temporary job files (git-ignored)
bin/               yt-dlp / ffmpeg downloaded at build time (git-ignored)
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

## Deploy on Render

Render's native Node runtime includes FFmpeg, but it does **not** include `yt-dlp`.
Installing it with `sudo apt-get` will not work, and writing a binary to `/tmp` or
`/usr/local/bin` during the build will not reliably reach the running service.

Use the included installer so both tools live in the project folder:

| Setting | Value |
| --- | --- |
| Language | `Node` |
| Build Command | `npm install && bash scripts/install-engine.sh` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

`server/server.js` automatically picks up `bin/yt-dlp`, so no extra environment
variables are required. Check the deploy log for `yt-dlp <version>` and the
FFmpeg version. If the deploy log ends before those lines, the build command is
not the one shown above.

The old `render-build*.txt` / `render-build.cmd` files are drafts; Render does
not run them unless you reference one in the Build Command field. On Render,
the Build Command field is the only script Render executes automatically.

If YouTube asks Render's shared IP to confirm you are not a bot, add a cookies
file as a secret file and point `YTDLP_COOKIES` at it (see the table below).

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
| `YT_DLP_PATH` | Custom path to the `yt-dlp` executable. Defaults to `./bin/yt-dlp` when present, otherwise `yt-dlp` on `PATH`. |
| `FFMPEG_PATH` | Custom path to the FFmpeg executable. Defaults to `./bin/ffmpeg` when present, otherwise `ffmpeg` on `PATH`. |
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
