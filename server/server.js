'use strict';

const express = require('express');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const execFileAsync = promisify(execFile);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.join(__dirname, '..');
const CLIENT_DIR = path.join(ROOT_DIR, 'client');
const DOWNLOAD_DIR = path.join(ROOT_DIR, 'downloads');
const BIN_DIR = path.join(ROOT_DIR, 'bin');

function resolveBinary(name, envValue) {
  if (envValue) return envValue;
  const candidates =
    process.platform === 'win32'
      ? [`${name}.exe`]
      : [name, `${name}_linux`, `${name}_linux_aarch64`];
  for (const candidate of candidates) {
    const localPath = path.join(BIN_DIR, candidate);
    if (fs.existsSync(localPath)) return localPath;
  }
  return name;
}

const YT_DLP = resolveBinary('yt-dlp', process.env.YT_DLP_PATH);
const FFMPEG = resolveBinary('ffmpeg', process.env.FFMPEG_PATH);
const HAS_LOCAL_FFMPEG = FFMPEG !== 'ffmpeg';
const INFO_TTL = 15 * 60 * 1000;
const JOB_TTL = 45 * 60 * 1000;
const MAX_ACTIVE_JOBS = 2;

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

app.disable('x-powered-by');
app.use(express.json({ limit: '24kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(
  express.static(CLIENT_DIR, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

const mediaStore = new Map();
const jobs = new Map();
const infoCache = new Map();
const pendingInfo = new Map();
const rateBuckets = new Map();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function normalizeYouTubeUrl(value) {
  if (typeof value !== 'string') throw new Error('Paste a YouTube link to begin.');
  let raw = value.trim();
  if (!raw) throw new Error('Paste a YouTube link to begin.');
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That does not look like a valid link.');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only http and https links are supported.');
  }

  const host = url.hostname.replace(/^www\./i, '').toLowerCase();
  const allowedHosts = new Set([
    'youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be',
    'youtube-nocookie.com',
  ]);

  if (!allowedHosts.has(host)) {
    throw new Error('Only YouTube links are supported.');
  }

  if (host === 'youtu.be') {
    if (!url.pathname.slice(1).trim()) throw new Error('That YouTube link is missing a video ID.');
  } else if (url.pathname === '/watch') {
    if (!url.searchParams.get('v')) throw new Error('That YouTube link is missing a video ID.');
  } else if (!/^\/(shorts|live|embed)\/[^/]+/.test(url.pathname)) {
    throw new Error('Use a video, Shorts, live replay, or youtu.be link.');
  }

  // Force HTTPS and strip playlist/radio parameters so a single video is always fetched.
  url.protocol = 'https:';
  ['list', 'index', 'start_radio', 'radio'].forEach((key) => url.searchParams.delete(key));
  return url.toString();
}

function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip || 'local';
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
      return res.status(429).json({ error: 'That was a lot at once. Give it a minute and try again.' });
    }
    return next();
  };
}

function ytBaseArgs() {
  const args = ['--no-playlist', '--no-warnings', '--socket-timeout', '20'];
  if (HAS_LOCAL_FFMPEG) args.push('--ffmpeg-location', FFMPEG);
  if (process.env.YTDLP_COOKIES) args.push('--cookies', process.env.YTDLP_COOKIES);
  if (process.env.YTDLP_PROXY) args.push('--proxy', process.env.YTDLP_PROXY);
  if (process.env.YTDLP_EXTRACTOR_ARGS) {
    args.push('--extractor-args', process.env.YTDLP_EXTRACTOR_ARGS);
  }
  return args;
}

function codecRank(vcodec = '') {
  if (vcodec.startsWith('av01')) return 3;
  if (vcodec.startsWith('vp9') || vcodec.startsWith('vp09')) return 2;
  if (vcodec.startsWith('avc1')) return 1;
  return 0;
}

function codecLabel(vcodec = '') {
  if (vcodec.startsWith('av01')) return 'AV1';
  if (vcodec.startsWith('vp9') || vcodec.startsWith('vp09')) return 'VP9';
  if (vcodec.startsWith('avc1')) return 'H.264';
  return 'Video';
}

function audioCodecLabel(acodec = '') {
  if (acodec.startsWith('opus')) return 'Opus';
  if (acodec.startsWith('mp4a')) return 'AAC';
  if (acodec.startsWith('vorbis')) return 'Vorbis';
  return 'Audio';
}

function qualityName(height, fps) {
  const names = {
    4320: '8K UHD',
    2160: '4K UHD',
    1440: 'QHD',
    1080: 'Full HD',
    720: 'HD',
    480: 'SD',
    360: 'SD',
    240: 'Low',
    144: 'Low',
  };
  const base = names[height] || `${height}p`;
  return fps && fps >= 50 ? `${base} · ${Math.round(fps)} fps` : base;
}

function estimateSize(format, duration) {
  if (Number.isFinite(format.filesize) && format.filesize > 0) return format.filesize;
  if (Number.isFinite(format.filesize_approx) && format.filesize_approx > 0) {
    return format.filesize_approx;
  }
  if (format.tbr && duration) return (format.tbr * 1000 * duration) / 8;
  return 0;
}

function pureVideoFormats(formats) {
  return formats.filter((format) => {
    if (!format || format.vcodec === 'none' || !format.height) return false;
    if (format.has_drm) return false;
    if (!format.protocol || !/^https?$/i.test(format.protocol)) return false;
    return true;
  });
}

function pureAudioFormats(formats) {
  return formats.filter((format) => {
    if (!format || !format.acodec || format.acodec === 'none') return false;
    if (format.vcodec && format.vcodec !== 'none') return false;
    if (format.has_drm) return false;
    if (format.format_id && String(format.format_id).includes('-drc')) return false;
    if (!format.protocol || !/^https?$/i.test(format.protocol)) return false;
    return true;
  });
}

function chooseVideo(candidates, mode) {
  let pool = candidates;
  if (mode === 'compatible') {
    pool = candidates.filter((format) => format.vcodec && format.vcodec.startsWith('avc1'));
  } else {
    const modern = candidates.filter((format) => codecRank(format.vcodec) >= 2);
    if (modern.length) pool = modern;
  }
  if (!pool.length) return null;

  return [...pool].sort((a, b) => {
    const hdrA = a.dynamic_range && a.dynamic_range !== 'SDR' ? 1 : 0;
    const hdrB = b.dynamic_range && b.dynamic_range !== 'SDR' ? 1 : 0;
    if (hdrB !== hdrA) return hdrB - hdrA;
    if ((b.fps || 0) !== (a.fps || 0)) return (b.fps || 0) - (a.fps || 0);
    if (codecRank(b.vcodec) !== codecRank(a.vcodec)) return codecRank(b.vcodec) - codecRank(a.vcodec);
    return (b.tbr || 0) - (a.tbr || 0);
  })[0];
}

function chooseAudio(candidates, preferredExt) {
  if (!candidates.length) return null;
  const pool = candidates.filter((format) => format.ext === preferredExt);
  const source = pool.length ? pool : candidates;
  return [...source].sort((a, b) => {
    if ((b.abr || b.tbr || 0) !== (a.abr || a.tbr || 0)) {
      return (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
    }
    return (b.filesize || b.filesize_approx || 0) - (a.filesize || a.filesize_approx || 0);
  })[0];
}

function outputContainer(video, audio) {
  if (video.vcodec && video.vcodec.startsWith('avc1') && audio.ext === 'm4a') return 'mp4';
  if (video.ext === 'webm' || audio.ext === 'webm') return 'webm';
  return 'mp4';
}

function buildMedia(raw) {
  const duration = Number(raw.duration) || 0;
  const videos = pureVideoFormats(raw.formats || []);
  const audios = pureAudioFormats(raw.formats || []);

  const heights = [...new Set(videos.map((format) => Number(format.height)).filter(Boolean))]
    .sort((a, b) => b - a);

  const fidelity = new Map();
  const compatible = new Map();

  for (const height of heights) {
    const atHeight = videos.filter((format) => Number(format.height) === height);

    const fidelityVideo = chooseVideo(atHeight, 'fidelity');
    if (fidelityVideo) {
      const preferredAudio = codecRank(fidelityVideo.vcodec) >= 2 ? 'webm' : 'm4a';
      const audio = chooseAudio(audios, preferredAudio);
      if (audio) {
        const container = outputContainer(fidelityVideo, audio);
        fidelity.set(height, {
          height,
          fps: fidelityVideo.fps || null,
          videoFormatId: fidelityVideo.format_id,
          audioFormatId: audio.format_id,
          container,
          codec: codecLabel(fidelityVideo.vcodec),
          audioCodec: audioCodecLabel(audio.acodec),
          audioBitrate: Math.round(Number(audio.abr) || 0),
          sizeBytes: Math.round(estimateSize(fidelityVideo, duration) + estimateSize(audio, duration)),
          name: qualityName(height, fidelityVideo.fps),
          label: `${height}p`,
        });
      }
    }

    const compatibleVideo = chooseVideo(atHeight, 'compatible');
    if (compatibleVideo) {
      const audio = chooseAudio(audios, 'm4a');
      if (audio && audio.ext === 'm4a') {
        compatible.set(height, {
          height,
          fps: compatibleVideo.fps || null,
          videoFormatId: compatibleVideo.format_id,
          audioFormatId: audio.format_id,
          container: 'mp4',
          codec: 'H.264',
          audioCodec: 'AAC',
          audioBitrate: Math.round(Number(audio.abr) || 0),
          sizeBytes: Math.round(
            estimateSize(compatibleVideo, duration) + estimateSize(audio, duration),
          ),
          name: qualityName(height, compatibleVideo.fps),
          label: `${height}p`,
        });
      }
    }
  }

  // Audio-only downloads keep the original encoded stream; nothing is re-encoded.
  const audioOnly = chooseAudio(audios, 'm4a');
  const audioInternal = audioOnly
    ? {
        formatId: audioOnly.format_id,
        ext: audioOnly.ext,
        codec: audioCodecLabel(audioOnly.acodec),
        bitrate: Math.round(Number(audioOnly.abr) || 0),
        sizeBytes: Math.round(estimateSize(audioOnly, duration)),
      }
    : null;

  const toPublicList = (map) =>
    [...map.values()]
      .sort((a, b) => b.height - a.height)
      .map(({ videoFormatId, audioFormatId, ...rest }) => rest);

  const publicQualities = {
    fidelity: toPublicList(fidelity),
    compatible: toPublicList(compatible),
  };

  if (publicQualities.fidelity.length) {
    publicQualities.fidelity[0].best = true;
  }
  if (publicQualities.compatible.length) {
    publicQualities.compatible[0].best = true;
  }

  const thumbnail =
    raw.thumbnail ||
    (raw.thumbnails && raw.thumbnails.length
      ? [...raw.thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0))[0].url
      : null);

  const publicInfo = {
    mediaId: null,
    title: raw.title || 'Untitled video',
    channel: raw.channel || raw.uploader || 'YouTube',
    duration,
    durationText: formatDuration(duration),
    views: Number(raw.view_count) || 0,
    viewsText: raw.view_count ? formatCount(raw.view_count) : null,
    thumbnail,
    maxHeight: publicQualities.fidelity[0]?.height || publicQualities.compatible[0]?.height || 0,
    qualities: publicQualities,
    audio: audioInternal
      ? {
          label: audioInternal.codec,
          ext: audioInternal.ext,
          codec: audioInternal.codec,
          bitrate: audioInternal.bitrate,
          sizeBytes: audioInternal.sizeBytes,
        }
      : null,
  };

  return {
    publicInfo,
    internal: { qualities: { fidelity, compatible }, audio: audioInternal },
  };
}

function formatDuration(seconds) {
  if (!seconds) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B views`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M views`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K views`;
  return `${n} views`;
}

function safeFileName(value) {
  return String(value || 'video')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'video';
}

function friendlyError(stderr = '') {
  const text = String(stderr).toLowerCase();
  if (text.includes('sign in') || text.includes('not a bot') || text.includes('login')) {
    return 'YouTube asked this server to confirm a sign-in. Try again shortly, or configure a cookies file for the server.';
  }
  if (text.includes('private video')) return 'This video is private, so it cannot be downloaded.';
  if (text.includes('age-restricted') || text.includes('confirm your age')) {
    return 'This video is age-restricted. A cookies file is required to download it.';
  }
  if (text.includes('video unavailable') || text.includes('not available')) {
    return 'This video is unavailable in this region or has been removed.';
  }
  if (text.includes('ffmpeg') || text.includes('merger')) {
    return 'Video and audio could not be muxed. Make sure FFmpeg is installed and on PATH.';
  }
  if (text.includes('unsupported url')) return 'That link is not a supported YouTube video.';
  return 'The request could not be completed. Try another video or quality.';
}

function jsonError(res, status, message) {
  return res.status(status).json({ error: message });
}

/* ------------------------------------------------------------------ */
/* Info                                                                */
/* ------------------------------------------------------------------ */

async function fetchVideoInfo(url) {
  const args = [...ytBaseArgs(), '--skip-download', '--dump-single-json', url];
  try {
    const { stdout } = await execFileAsync(YT_DLP, args, {
      timeout: 90000,
      maxBuffer: 96 * 1024 * 1024,
      windowsHide: true,
    });
    const raw = JSON.parse(stdout);
    if (!raw || raw._type === 'playlist' || raw.playlist) {
      throw new Error('Playlists are not supported. Open a single video and try again.');
    }
    if (raw.is_live) {
      throw new Error('Live streams are not supported yet. Try a finished live replay.');
    }
    const built = buildMedia(raw);
    if (!built.publicInfo.qualities.fidelity.length && !built.publicInfo.qualities.compatible.length) {
      throw new Error('No downloadable video streams were found for this link.');
    }
    return built;
  } catch (error) {
    if (error.message && !error.stderr && !error.killed) {
      if (
        error.message.startsWith('Playlists') ||
        error.message.startsWith('Live streams') ||
        error.message.startsWith('No downloadable')
      ) {
        throw error;
      }
    }
    console.error('[info]', String(error.stderr || error.message || error).slice(-2000));
    throw new Error(friendlyError(error.stderr || error.message));
  }
}

app.post('/api/info', rateLimit(18, 60_000), async (req, res) => {
  let url;
  try {
    url = normalizeYouTubeUrl(req.body?.url);
  } catch (error) {
    return jsonError(res, 400, error.message);
  }

  let cached = infoCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    const mediaId = crypto.randomBytes(12).toString('hex');
    const publicInfo = { ...cached.publicInfo, mediaId };
    mediaStore.set(mediaId, {
      url,
      title: publicInfo.title,
      internal: cached.internal,
      expiresAt: Date.now() + INFO_TTL,
    });
    return res.json(publicInfo);
  }

  try {
    let promise = pendingInfo.get(url);
    if (!promise) {
      promise = fetchVideoInfo(url).finally(() => pendingInfo.delete(url));
      pendingInfo.set(url, promise);
    }
    const built = await promise;
    infoCache.set(url, { ...built, expiresAt: Date.now() + INFO_TTL });

    const mediaId = crypto.randomBytes(12).toString('hex');
    const publicInfo = { ...built.publicInfo, mediaId };
    mediaStore.set(mediaId, {
      url,
      title: publicInfo.title,
      internal: built.internal,
      expiresAt: Date.now() + INFO_TTL,
    });

    return res.json(publicInfo);
  } catch (error) {
    return jsonError(res, 422, error.message);
  }
});

/* ------------------------------------------------------------------ */
/* Download jobs                                                       */
/* ------------------------------------------------------------------ */

function parseProgressLine(line) {
  // yt-dlp treats the "download:" part of --progress-template as a type
  // filter and prints only the template, so the line starts with the percent.
  const match = line.match(/^\s*([\d.]+)%\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)/);
  if (!match) return null;
  return {
    percent: Number.parseFloat(match[1]),
    speed: match[2].trim(),
    eta: match[3].trim(),
    downloaded: Number.parseInt(match[4], 10) || 0,
    total: Number.parseInt(match[5], 10) || 0,
  };
}

function findOutputFile(directory) {
  const files = fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => !name.endsWith('.part') && !name.endsWith('.ytdl'))
    .map((name) => {
      const filePath = path.join(directory, name);
      return { name, filePath, size: fs.statSync(filePath).size };
    })
    .sort((a, b) => b.size - a.size);
  return files[0] || null;
}

function startJob(job, selection) {
  const outputTemplate = path.join(job.directory, 'media.%(ext)s');
  const args = [
    ...ytBaseArgs(),
    '--newline',
    '--color',
    'no_color',
    '--progress',
    '--progress-template',
    '%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes_estimate)s',
    '--output',
    outputTemplate,
    '-f',
    selection.selector,
  ];

  if (selection.container) {
    args.push('--merge-output-format', selection.container);
  }
  args.push(job.url);

  job.status = 'running';
  job.stage = selection.stage;
  job.stageIndex = 0;
  job.percent = 0;

  const child = spawn(YT_DLP, args, { windowsHide: true });
  job.child = child;
  let stderr = '';

  const stdout = readline.createInterface({ input: child.stdout });

  const handleLine = (line) => {
    if (!line) return;

    if (/^\[download\]\s+Destination:/.test(line)) {
      job.stageIndex += 1;
      if (selection.kind === 'video') {
        if (job.stageIndex === 1) {
          job.stage = 'video';
          job.percent = Math.max(job.percent, 1);
        } else {
          job.stage = 'audio';
          job.percent = Math.max(job.percent, 82);
        }
      } else {
        job.stage = 'audio';
      }
    }

    const progress = parseProgressLine(line);
    if (progress && Number.isFinite(progress.percent)) {
      if (selection.kind === 'video') {
        job.percent = job.stageIndex >= 2 ? 82 + progress.percent * 0.08 : progress.percent * 0.8;
      } else {
        job.percent = progress.percent * 0.9;
      }
      job.speed = progress.speed;
      job.eta = progress.eta;
      job.downloaded = progress.downloaded;
      job.total = progress.total;
    }

    if (line.includes('[Merger]')) {
      job.stage = 'muxing';
      job.percent = Math.max(job.percent, 94);
    } else if (line.includes('[ExtractAudio]') || line.includes('[VideoRemuxer]')) {
      job.stage = 'processing';
      job.percent = Math.max(job.percent, 93);
    }
  };

  stdout.on('line', handleLine);
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 24_000) stderr = stderr.slice(-24_000);
  });

  child.on('error', (error) => {
    job.status = 'error';
    job.error =
      error.code === 'ENOENT'
        ? 'yt-dlp was not found. Install it and make sure it is on PATH.'
        : 'The downloader could not start.';
    clearInterval(job.tick);
  });

  child.on('close', (code) => {
    stdout.close();
    clearInterval(job.tick);
    job.child = null;

    if (job.status === 'error') return;

    if (code !== 0) {
      console.error('[download]', stderr.slice(-4000));
      job.status = 'error';
      job.error = friendlyError(stderr);
      return;
    }

    try {
      const file = findOutputFile(job.directory);
      if (!file) {
        job.status = 'error';
        job.error = 'The download finished, but no media file was produced.';
        return;
      }

      const ext = path.extname(file.name).slice(1).toLowerCase() || 'mp4';
      const suffix = selection.kind === 'audio' ? 'audio' : `${selection.height}p`;
      job.filePath = file.filePath;
      job.fileSize = file.size;
      job.extension = ext;
      job.downloadName = `${safeFileName(job.title)} - ${suffix}.${ext}`;
      job.status = 'complete';
      job.stage = 'complete';
      job.percent = 100;
      job.speed = '';
      job.eta = '';
      job.completedAt = Date.now();
    } catch (error) {
      console.error('[download:file]', error);
      job.status = 'error';
      job.error = 'The media file could not be read after processing.';
    }
  });

  // Some operations (remux, merge) do not emit progress. Keep the UI honest.
  job.tick = setInterval(() => {
    if (job.status !== 'running') return;
    if (job.stage === 'muxing') {
      job.percent = Math.min(99, Math.max(job.percent, 94) + 0.5);
    }
  }, 900);
}

app.post('/api/download', rateLimit(8, 60_000), (req, res) => {
  const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId : '';
  const media = mediaStore.get(mediaId);
  if (!media || media.expiresAt <= Date.now()) {
    return jsonError(res, 410, 'This video link has expired. Fetch the link again.');
  }

  const activeJobs = [...jobs.values()].filter((job) =>
    ['queued', 'running'].includes(job.status),
  ).length;
  if (activeJobs >= MAX_ACTIVE_JOBS) {
    return jsonError(res, 429, 'Two downloads are already running. Let one finish, then try again.');
  }

  let selection;
  if (req.body?.kind === 'audio') {
    const audio = media.internal.audio;
    if (!audio) return jsonError(res, 400, 'No audio-only stream is available for this video.');
    if (!/^[A-Za-z0-9_.-]+$/.test(audio.formatId)) {
      return jsonError(res, 500, 'The audio stream could not be selected.');
    }
    selection = {
      kind: 'audio',
      selector: audio.formatId,
      container: null,
      stage: 'audio',
    };
  } else {
    const mode = req.body?.mode === 'compatible' ? 'compatible' : 'fidelity';
    const height = Number(req.body?.height);
    const quality = media.internal.qualities[mode]?.get(height);
    if (!quality) {
      return jsonError(res, 400, 'That quality is no longer available. Pick another option.');
    }
    if (
      !/^[A-Za-z0-9_.-]+$/.test(quality.videoFormatId) ||
      !/^[A-Za-z0-9_.-]+$/.test(quality.audioFormatId)
    ) {
      return jsonError(res, 500, 'The requested streams could not be selected.');
    }
    selection = {
      kind: 'video',
      selector: `${quality.videoFormatId}+${quality.audioFormatId}`,
      container: quality.container,
      stage: 'video',
      height,
      mode,
    };
  }

  const jobId = crypto.randomBytes(12).toString('hex');
  const directory = path.join(DOWNLOAD_DIR, jobId);
  fs.mkdirSync(directory, { recursive: true });

  const job = {
    id: jobId,
    url: media.url,
    title: media.title,
    directory,
    status: 'queued',
    stage: selection.stage,
    stageIndex: 0,
    percent: 0,
    speed: '',
    eta: '',
    downloaded: 0,
    total: 0,
    error: null,
    createdAt: Date.now(),
    expiresAt: Date.now() + JOB_TTL,
    kind: selection.kind,
    mode: selection.mode || null,
    height: selection.height || null,
    child: null,
    tick: null,
  };

  jobs.set(jobId, job);
  startJob(job, selection);

  return res.status(202).json({
    jobId,
    status: job.status,
    stage: job.stage,
    kind: selection.kind,
    height: selection.height || null,
    mode: selection.mode || null,
  });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return jsonError(res, 404, 'Download job not found.');
  return res.json({
    id: job.id,
    status: job.status,
    stage: job.stage,
    percent: Math.round(Math.min(100, Math.max(0, job.percent || 0))),
    speed: job.speed || '',
    eta: job.eta || '',
    downloaded: job.downloaded || 0,
    total: job.total || 0,
    fileSize: job.fileSize || 0,
    extension: job.extension || null,
    downloadName: job.downloadName || null,
    error: job.status === 'error' ? job.error : null,
  });
});

app.get('/api/jobs/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return jsonError(res, 404, 'Download job not found.');
  if (job.status !== 'complete' || !job.filePath || !fs.existsSync(job.filePath)) {
    return jsonError(res, 409, 'That file is not ready yet.');
  }
  res.setHeader('Cache-Control', 'private, no-store');
  return res.download(job.filePath, job.downloadName || path.basename(job.filePath), (error) => {
    if (error && !res.headersSent) {
      res.status(500).end('The file could not be sent.');
    }
  });
});

app.get('/api/health', async (_req, res) => {
  const [ytResult, ffResult] = await Promise.allSettled([
    execFileAsync(YT_DLP, ['--version'], { timeout: 10000, windowsHide: true }),
    execFileAsync(FFMPEG, ['-version'], { timeout: 10000, windowsHide: true }),
  ]);

  if (ytResult.status === 'rejected') {
    return res.status(503).json({
      ok: false,
      error: 'yt-dlp is not available. Run scripts/install-engine.sh during the build.',
    });
  }
  if (ffResult.status === 'rejected') {
    return res.status(503).json({
      ok: false,
      error: 'FFmpeg is not available. It is required to merge video and audio.',
    });
  }

  const version = ytResult.value.stdout.trim();
  const ffmpegLine = ffResult.value.stdout.split('\n')[0] || '';
  const ffmpegVersion = ffmpegLine.match(/ffmpeg version\s+(\S+)/i)?.[1] || 'available';

  return res.json({
    ok: true,
    engine: 'yt-dlp',
    version,
    ffmpeg: ffmpegVersion,
  });
});

/* ------------------------------------------------------------------ */
/* Expiry                                                              */
/* ------------------------------------------------------------------ */

setInterval(() => {
  const now = Date.now();

  for (const [id, media] of mediaStore) {
    if (media.expiresAt <= now) mediaStore.delete(id);
  }
  for (const [url, cached] of infoCache) {
    if (cached.expiresAt <= now) infoCache.delete(url);
  }
  for (const [key, bucket] of rateBuckets) {
    if (bucket.resetAt <= now) rateBuckets.delete(key);
  }
  for (const [id, job] of jobs) {
    if (job.status === 'running' || job.status === 'queued') continue;
    if (job.expiresAt > now) continue;
    jobs.delete(id);
    if (job.directory) {
      fs.rm(job.directory, { recursive: true, force: true }, () => {});
    }
  }
}, 60_000).unref();

// Clear stale temp folders left by a previous run.
for (const name of fs.readdirSync(DOWNLOAD_DIR)) {
  const target = path.join(DOWNLOAD_DIR, name);
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

app.listen(PORT, () => {
  console.log(`MTUBE is running at http://localhost:${PORT}`);
  console.log(`Using yt-dlp: ${YT_DLP}`);
  console.log(`Using FFmpeg: ${FFMPEG}`);
});
