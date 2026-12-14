'use strict';

/* ------------------------------------------------------------------ */
/* Elements                                                            */
/* ------------------------------------------------------------------ */

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const header = $('.global-nav');
const menuToggle = $('.menu-toggle');
const mobileNav = $('#mobile-nav');
const themeToggle = $('#theme-toggle');
const fetchForm = $('#fetch-form');
const urlInput = $('#url-input');
const pasteButton = $('#paste-button');
const fetchButton = $('#fetch-button');
const heroError = $('#hero-error');
const workspace = $('#workspace');
const loadingPanel = $('#loading-panel');
const workspaceError = $('#workspace-error');
const resultShell = $('#result-shell');
const heroPreview = $('#hero-preview');
const heroQualityChip = $('#hero-quality-chip');
const heroMediaTitle = $('#hero-media-title');
const resultThumb = $('#result-thumb');
const resultTitle = $('#result-title');
const resultMeta = $('#result-meta');
const modeSwitch = $('#mode-switch');
const modeNote = $('#mode-note');
const qualityGrid = $('#quality-grid');
const audioGuaranteeText = $('#audio-guarantee-text');
const audioBadge = $('#audio-badge');
const selectionTitle = $('#selection-title');
const selectionSub = $('#selection-sub');
const audioOnlyButton = $('#audio-only-button');
const downloadButton = $('#download-button');
const downloadButtonLabel = $('#download-button-label');
const progressPanel = $('#progress-panel');
const progressStage = $('#progress-stage');
const progressPercent = $('#progress-percent');
const progressTrack = $('#progress-track');
const progressFill = $('#progress-fill');
const progressDetail = $('#progress-detail');
const progressEta = $('#progress-eta');
const progressActions = $('#progress-actions');
const progressCompleteCopy = $('#progress-complete-copy');
const downloadAgain = $('#download-again');
const downloadError = $('#download-error');
const newLinkButton = $('#new-link');
const resultDuration = $('#result-duration');
const mobileDock = $('#mobile-dock');
const dockProgress = $('#dock-progress');
const dockProgressFill = $('#dock-progress-fill');
const dockTitle = $('#dock-title');
const dockSub = $('#dock-sub');
const dockButton = $('#dock-button');
const dockButtonLabel = $('#dock-button-label');
const toast = $('#toast');

const HERO_IMAGE = '/assets/hero-landscape.jpg';
const HERO_IMAGE_ALT =
  'A cinematic mountain landscape representing the video being downloaded';

const state = {
  media: null,
  mode: 'fidelity',
  selectedHeight: null,
  loading: false,
  downloading: false,
  jobId: null,
  pollTimer: null,
  toastTimer: null,
  progress: { percent: 0, stage: '', detail: '' },
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function addClass(node, className) {
  if (node) node.classList.add(className);
}

function removeClass(node, className) {
  if (node) node.classList.remove(className);
}

function labelForHeight(height) {
  const labels = { 4320: '8K', 2160: '4K', 1440: '1440p', 1080: '1080p', 720: '720p' };
  return labels[height] || `${height}p`;
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return 'Size pending';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  const digits = amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits)} ${units[index]}`;
}

function cleanSpeed(speed) {
  if (!speed || speed === 'N/A' || speed === 'Unknown') return '';
  return speed.replace(/\s+/g, ' ');
}

function cleanEta(eta) {
  if (!eta || eta === 'N/A' || eta === 'Unknown' || eta === '--:--') return '';
  return eta;
}

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

function setHeroError(message) {
  if (!heroError) return;
  heroError.textContent = message || '';
  heroError.hidden = !message;
}

function setWorkspaceError(message) {
  if (!workspaceError) return;
  workspaceError.textContent = message || '';
  workspaceError.hidden = !message;
}

function makeWaveform(container, count, maxHeight) {
  if (!container) return;
  container.replaceChildren();
  for (let index = 0; index < count; index += 1) {
    const bar = document.createElement('span');
    const wave =
      Math.abs(Math.sin(index * 0.58 + 0.4)) * 0.55 +
      Math.abs(Math.cos(index * 0.21 + 1.1)) * 0.3 +
      0.08;
    const height = Math.round(5 + wave * maxHeight);
    bar.style.height = `${height}px`;
    bar.style.opacity = String(0.55 + wave * 0.42);
    container.appendChild(bar);
  }
}

function isYouTubeLink(value) {
  let raw = String(value || '').trim();
  if (!raw) return false;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    if (
      ![
        'youtube.com',
        'm.youtube.com',
        'music.youtube.com',
        'youtube-nocookie.com',
        'youtu.be',
      ].includes(host)
    ) {
      return false;
    }
    if (host === 'youtu.be') return Boolean(url.pathname.slice(1).trim());
    if (url.pathname === '/watch') return Boolean(url.searchParams.get('v'));
    return /^\/(shorts|live|embed)\/[^/]+/.test(url.pathname);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

const THEME_KEY = 'mtube-theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(theme, persist) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#000000' : '#ffffff');
  if (themeToggle) {
    themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
    themeToggle.setAttribute(
      'aria-label',
      theme === 'dark' ? 'Switch to light appearance' : 'Switch to dark appearance',
    );
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* storage can be unavailable in private contexts */
    }
  }
}

if (themeToggle) {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);
  themeToggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
  });

  darkQuery.addEventListener?.('change', (event) => {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {
      /* ignore */
    }
    if (saved !== 'light' && saved !== 'dark') {
      applyTheme(event.matches ? 'dark' : 'light', false);
    }
  });
}

function updateNavScroll() {
  if (header) header.classList.toggle('is-scrolled', window.scrollY > 8);
}

updateNavScroll();
window.addEventListener('scroll', updateNavScroll, { passive: true });

function setMenu(open) {
  if (!header || !menuToggle) return;
  header.classList.toggle('nav-open', open);
  document.body.classList.toggle('nav-open', open);
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
}

if (menuToggle) {
  menuToggle.addEventListener('click', () => {
    setMenu(!header.classList.contains('nav-open'));
  });
}

if (mobileNav) {
  mobileNav.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false);
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && header?.classList.contains('nav-open')) {
    setMenu(false);
  }
});

window.addEventListener('resize', () => {
  if (window.innerWidth > 900) setMenu(false);
});

$$('[data-focus-url]').forEach((link) => {
  link.addEventListener('click', () => {
    window.setTimeout(() => {
      $('#download')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(() => urlInput?.focus({ preventScroll: true }), 420);
    }, 80);
  });
});

/* ------------------------------------------------------------------ */
/* Paste                                                               */
/* ------------------------------------------------------------------ */

if (pasteButton) {
  pasteButton.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        showToast('The clipboard is empty.');
        return;
      }
      urlInput.value = text.trim();
      urlInput.focus();
      showToast('Link pasted. Press Fetch video.');
    } catch {
      showToast('Clipboard access is blocked. Use Ctrl + V instead.');
      urlInput.focus();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Fetch video info                                                    */
/* ------------------------------------------------------------------ */

function setFetchLoading(loading) {
  state.loading = loading;
  if (!fetchButton) return;
  fetchButton.disabled = loading;
  fetchButton.classList.toggle('is-loading', loading);
  fetchButton.setAttribute('aria-busy', String(loading));
}

function firstAvailableMode(data) {
  if (data.qualities?.fidelity?.length) return 'fidelity';
  if (data.qualities?.compatible?.length) return 'compatible';
  return 'fidelity';
}

async function requestInfo(url) {
  const response = await fetch('/api/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(payload?.error || 'The video could not be read. Try again.');
  }
  return payload;
}

async function handleFetch(event) {
  event.preventDefault();
  if (state.loading) return;

  const value = urlInput?.value?.trim() || '';
  if (!isYouTubeLink(value)) {
    setHeroError('Paste a YouTube video link — youtube.com, youtu.be or Shorts.');
    urlInput?.focus();
    return;
  }

  setHeroError('');
  setWorkspaceError('');
  setFetchLoading(true);
  const previousMedia = state.media;
  state.media = null;
  updateDock();

  if (workspace) workspace.hidden = false;
  if (loadingPanel) loadingPanel.hidden = false;
  if (resultShell) resultShell.hidden = true;

  try {
    const data = await requestInfo(value);
    state.media = data;
    state.mode = firstAvailableMode(data);
    const activeList = data.qualities?.[state.mode] || [];
    state.selectedHeight = activeList[0]?.height ?? null;

    renderResult();
    updateHeroPreview(data);

    if (loadingPanel) loadingPanel.hidden = true;
    if (resultShell) resultShell.hidden = false;
    updateDock();
    if (workspace) {
      window.requestAnimationFrame(() => {
        workspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  } catch (error) {
    if (loadingPanel) loadingPanel.hidden = true;
    state.media = previousMedia;
    if (state.media) {
      renderResult();
      if (resultShell) resultShell.hidden = false;
      setWorkspaceError(error.message || 'The new link could not be read. The previous video is still here.');
    } else if (workspace) {
      workspace.hidden = true;
    }
    updateDock();
    setHeroError(error.message || 'The video could not be read. Try again.');
  } finally {
    setFetchLoading(false);
  }
}

if (fetchForm) {
  fetchForm.addEventListener('submit', handleFetch);
}

function updateHeroPreview(data) {
  if (!heroPreview) return;
  if (data.thumbnail) {
    heroPreview.src = data.thumbnail;
    heroPreview.alt = data.title ? `Thumbnail for ${data.title}` : 'Video thumbnail';
  }
  if (heroQualityChip) {
    heroQualityChip.textContent = data.maxHeight
      ? `Up to ${labelForHeight(data.maxHeight)}`
      : 'Source loaded';
  }
  if (heroMediaTitle) heroMediaTitle.textContent = 'Source loaded.';
}

/* ------------------------------------------------------------------ */
/* Render result                                                       */
/* ------------------------------------------------------------------ */

function activeQualityList() {
  return state.media?.qualities?.[state.mode] || [];
}

function currentQuality() {
  return activeQualityList().find((quality) => quality.height === state.selectedHeight) || null;
}

function renderResult() {
  if (!state.media) return;

  const media = state.media;
  if (resultTitle) resultTitle.textContent = media.title;
  if (resultMeta) {
    const bits = [media.channel, media.durationText];
    if (media.viewsText) bits.push(media.viewsText);
    resultMeta.textContent = bits.filter(Boolean).join('  ·  ');
  }
  if (resultThumb) {
    resultThumb.src = media.thumbnail || HERO_IMAGE;
    resultThumb.alt = media.title ? `Thumbnail for ${media.title}` : 'Video thumbnail';
    resultThumb.onerror = () => {
      resultThumb.onerror = null;
      resultThumb.src = HERO_IMAGE;
    };
  }
  if (resultDuration) {
    resultDuration.textContent = media.durationText || '';
    resultDuration.hidden = !media.durationText;
  }

  renderModes();
  renderQualities();
  updateModeCopy();
  updateSelection();
  hideProgress();
}

function renderModes() {
  if (!modeSwitch) return;
  $$('.mode-chip', modeSwitch).forEach((button) => {
    const mode = button.dataset.mode;
    const available = (state.media?.qualities?.[mode] || []).length > 0;
    button.disabled = !available || state.downloading;
    button.classList.toggle('is-selected', mode === state.mode);
    button.setAttribute('aria-selected', String(mode === state.mode));
    button.tabIndex = mode === state.mode ? 0 : -1;
  });
}

function renderQualities() {
  if (!qualityGrid) return;
  qualityGrid.replaceChildren();

  const list = activeQualityList();
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'mode-note';
    empty.textContent = 'No streams are available in this container for this video.';
    qualityGrid.appendChild(empty);
    return;
  }

  if (!list.some((quality) => quality.height === state.selectedHeight)) {
    state.selectedHeight = list[0].height;
  }

  for (const quality of list) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'quality-card';
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', String(quality.height === state.selectedHeight));
    card.dataset.height = String(quality.height);
    card.disabled = state.downloading;

    const top = document.createElement('span');
    top.className = 'q-top';

    const height = document.createElement('span');
    height.className = 'q-height';
    height.textContent = quality.label;

    const badge = document.createElement('span');
    badge.className = 'q-badge';
    badge.textContent = 'Best';
    badge.hidden = !quality.best;

    top.append(height, badge);

    const name = document.createElement('span');
    name.className = 'q-name';
    name.textContent = quality.name;

    const meta = document.createElement('span');
    meta.className = 'q-meta';

    const codec = document.createElement('span');
    codec.className = 'q-codec';
    const audioBitrate = quality.audioBitrate ? ` ${quality.audioBitrate} kbps` : '';
    codec.textContent = `${quality.container.toUpperCase()} · ${quality.codec} + ${quality.audioCodec}${audioBitrate}`;

    const size = document.createElement('span');
    size.className = 'q-size';
    size.textContent = `~${formatBytes(quality.sizeBytes)}`;

    meta.append(codec, size);

    card.append(top, name, meta);
    card.addEventListener('click', () => {
      if (state.downloading) return;
      state.selectedHeight = quality.height;
      $$('.quality-card', qualityGrid).forEach((other) => {
        other.setAttribute('aria-checked', String(Number(other.dataset.height) === quality.height));
      });
      updateSelection();
      hideProgress();
    });

    qualityGrid.appendChild(card);
  }
}

function updateModeCopy() {
  if (!state.media) return;
  const compatibleAvailable = (state.media.qualities?.compatible || []).length > 0;

  if (state.mode === 'compatible') {
    if (modeNote) modeNote.textContent = 'H.264 video with AAC audio for maximum player compatibility.';
    if (audioGuaranteeText) {
      audioGuaranteeText.textContent =
        'The best AAC audio track is muxed into the MP4. No silent downloads, no downgraded sound.';
    }
    if (audioBadge) audioBadge.textContent = 'AAC';
  } else {
    if (modeNote) {
      modeNote.textContent = compatibleAvailable
        ? 'AV1 or VP9 video with original Opus audio. No re-encode.'
        : 'AV1 or VP9 video with original audio. No re-encode.';
    }
    if (audioGuaranteeText) {
      audioGuaranteeText.textContent =
        'The highest-bitrate audio stream is muxed into your file. No silent downloads, no downgraded sound.';
    }
    const first = activeQualityList()[0];
    if (audioBadge) audioBadge.textContent = first?.audioCodec || 'Original';
  }

  if (audioOnlyButton) {
    const audio = state.media.audio;
    audioOnlyButton.hidden = !audio;
    audioOnlyButton.disabled = state.downloading;
    if (audio) {
      const bitrate = audio.bitrate ? ` · ${audio.bitrate} kbps` : '';
      audioOnlyButton.replaceChildren(
        document.createTextNode(
          `Just need the sound? Download ${audio.codec} audio only${bitrate} `,
        ),
      );
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      audioOnlyButton.appendChild(arrow);
    }
  }
}

function updateSelection() {
  const quality = currentQuality();
  if (!quality) {
    if (selectionTitle) selectionTitle.textContent = 'Choose a resolution';
    if (selectionSub) selectionSub.textContent = 'Every download includes the best available audio.';
    if (downloadButton) downloadButton.disabled = true;
    updateDock();
    return;
  }

  if (selectionTitle) {
    selectionTitle.textContent = `${quality.label} · ${quality.container.toUpperCase()}`;
  }
  if (selectionSub) {
    const bitrate = quality.audioBitrate ? ` · ${quality.audioBitrate} kbps` : '';
    selectionSub.textContent = `${quality.codec} video + ${quality.audioCodec} audio${bitrate} · ~${formatBytes(quality.sizeBytes)}`;
  }
  if (downloadButtonLabel) downloadButtonLabel.textContent = `Download ${quality.label}`;
  if (downloadButton) downloadButton.disabled = state.downloading;
  updateDock();
}

function updateDock() {
  if (!mobileDock) return;

  const visible =
    Boolean(state.media) &&
    Boolean(workspace) &&
    !workspace.hidden &&
    Boolean(resultShell) &&
    !resultShell.hidden;

  mobileDock.hidden = !visible;
  document.body.classList.toggle('has-mobile-dock', visible);
  if (!visible) return;

  const quality = currentQuality();
  const progress = state.progress;

  if (state.downloading) {
    if (dockProgress) dockProgress.hidden = false;
    if (dockProgressFill) dockProgressFill.style.width = `${progress.percent}%`;
    if (dockTitle) dockTitle.textContent = progress.stage || 'Preparing download';
    if (dockSub) {
      const percent = `${Math.round(progress.percent)}%`;
      dockSub.textContent = progress.detail ? `${percent} · ${progress.detail}` : percent;
    }
    if (dockButton) {
      dockButton.disabled = true;
      dockButton.classList.add('is-loading');
    }
    if (dockButtonLabel) dockButtonLabel.textContent = 'Downloading';
    return;
  }

  if (dockProgress) dockProgress.hidden = true;
  if (dockProgressFill) dockProgressFill.style.width = '0%';
  if (dockButton) {
    dockButton.disabled = !quality;
    dockButton.classList.remove('is-loading');
  }
  if (dockButtonLabel) dockButtonLabel.textContent = 'Download';
  if (dockTitle) {
    dockTitle.textContent = quality
      ? `${quality.label} · ${quality.container.toUpperCase()}`
      : 'Choose a resolution';
  }
  if (dockSub) {
    dockSub.textContent = quality
      ? `${formatBytes(quality.sizeBytes)} · ${quality.audioCodec} audio`
      : 'Pick a quality above';
  }
}

/* ------------------------------------------------------------------ */
/* Mode switching                                                      */
/* ------------------------------------------------------------------ */

if (modeSwitch) {
  modeSwitch.addEventListener('click', (event) => {
    const button = event.target.closest('.mode-chip');
    if (!button || button.disabled || state.downloading) return;
    const mode = button.dataset.mode;
    if (!['fidelity', 'compatible'].includes(mode) || mode === state.mode) return;

    state.mode = mode;
    const list = activeQualityList();
    state.selectedHeight = list[0]?.height ?? null;
    renderModes();
    renderQualities();
    updateModeCopy();
    updateSelection();
    hideProgress();
  });

  modeSwitch.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const buttons = $$('.mode-chip:not(:disabled)', modeSwitch);
    if (buttons.length < 2) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowRight' ? (index + 1) % buttons.length : (index - 1 + buttons.length) % buttons.length;
    buttons[next].focus();
  });
}

/* ------------------------------------------------------------------ */
/* Quality keyboard navigation                                         */
/* ------------------------------------------------------------------ */

if (qualityGrid) {
  qualityGrid.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const cards = $$('.quality-card', qualityGrid);
    if (!cards.length) return;
    event.preventDefault();
    const current = cards.indexOf(document.activeElement);
    const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
    const next = (current + step + cards.length) % cards.length;
    cards[next].focus();
  });
}

/* ------------------------------------------------------------------ */
/* Downloading                                                         */
/* ------------------------------------------------------------------ */

function setDownloading(disabled) {
  state.downloading = disabled;
  if (downloadButton) downloadButton.disabled = disabled || !currentQuality();
  if (audioOnlyButton) audioOnlyButton.disabled = disabled;
  if (newLinkButton) newLinkButton.disabled = disabled;
  $$('.quality-card', qualityGrid).forEach((card) => {
    card.disabled = disabled;
  });
  renderModes();
  updateDock();
}

function hideProgress() {
  if (!progressPanel) return;
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  state.progress = { percent: 0, stage: '', detail: '' };
  progressPanel.hidden = true;
  progressPanel.classList.remove('is-complete');
  progressActions.hidden = true;
  downloadError.hidden = true;
  progressFill.style.width = '0%';
  progressTrack.setAttribute('aria-valuenow', '0');
  progressPercent.textContent = '0%';
  progressStage.textContent = 'Preparing your download';
  progressDetail.textContent = 'Connecting to YouTube…';
  progressEta.textContent = '';
  downloadAgain.removeAttribute('href');
  updateDock();
}

function stageLabel(job) {
  if (job.status === 'complete') return 'Download complete';
  if (job.stage === 'video') return 'Downloading video';
  if (job.stage === 'audio') {
    return state.jobKind === 'audio' ? 'Downloading audio' : 'Downloading best audio';
  }
  if (job.stage === 'muxing') return 'Muxing video + audio';
  if (job.stage === 'processing') return 'Finalizing file';
  return 'Preparing your download';
}

function updateProgress(job) {
  const percent = Math.max(0, Math.min(100, Number(job.percent) || 0));
  if (progressPanel) progressPanel.classList.remove('is-complete');
  if (progressFill) progressFill.style.width = `${percent}%`;
  if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(Math.round(percent)));
  if (progressPercent) progressPercent.textContent = `${Math.round(percent)}%`;
  if (progressStage) progressStage.textContent = stageLabel(job);

  const downloaded = Number(job.downloaded) || 0;
  const total = Number(job.total) || 0;
  const speed = cleanSpeed(job.speed);
  const detailBits = [];
  if (downloaded) {
    detailBits.push(total ? `${formatBytes(downloaded)} of ${formatBytes(total)}` : formatBytes(downloaded));
  }
  if (speed) detailBits.push(speed);
  if (!detailBits.length) detailBits.push('Connecting to YouTube…');
  if (progressDetail) progressDetail.textContent = detailBits.join('  ·  ');

  const eta = cleanEta(job.eta);
  if (progressEta) progressEta.textContent = eta ? `${eta} remaining` : '';

  state.progress = {
    percent,
    stage: stageLabel(job),
    detail: detailBits.join('  ·  '),
  };
  updateDock();
}

function triggerBrowserDownload(jobId) {
  const anchor = document.createElement('a');
  anchor.href = `/api/jobs/${encodeURIComponent(jobId)}/file`;
  anchor.download = '';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function pollJob(jobId) {
  if (!state.downloading && !state.pollTimer) return;
  try {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      cache: 'no-store',
    });
    const job = await response.json().catch(() => null);
    if (!response.ok || !job) {
      throw new Error(job?.error || 'The download status could not be read.');
    }

    updateProgress(job);

    if (job.status === 'complete') {
      state.pollTimer = null;
      state.downloading = false;
      state.jobId = jobId;
      setDownloading(false);
      if (progressPanel) progressPanel.classList.add('is-complete');
      if (progressStage) progressStage.textContent = 'Download complete';
      if (progressPercent) progressPercent.textContent = '100%';
      if (progressFill) progressFill.style.width = '100%';
      if (progressDetail) {
        progressDetail.textContent = `${job.downloadName || 'Your file'} · ${formatBytes(job.fileSize)}`;
      }
      if (progressEta) progressEta.textContent = '';
      if (progressCompleteCopy) {
        progressCompleteCopy.textContent = 'Your download should begin automatically.';
      }
      if (downloadAgain) {
        downloadAgain.href = `/api/jobs/${encodeURIComponent(jobId)}/file`;
        downloadAgain.setAttribute('download', '');
      }
      if (progressActions) progressActions.hidden = false;
      showToast('Download ready. Your file is on its way.');
      window.setTimeout(() => triggerBrowserDownload(jobId), 350);
      return;
    }

    if (job.status === 'error') {
      state.pollTimer = null;
      state.downloading = false;
      setDownloading(false);
      if (progressPanel) progressPanel.classList.remove('is-complete');
      if (progressStage) progressStage.textContent = 'Download failed';
      if (downloadError) {
        downloadError.textContent = job.error || 'The download failed. Try another quality.';
        downloadError.hidden = false;
      }
      if (progressActions) progressActions.hidden = true;
      return;
    }

    state.pollTimer = setTimeout(() => pollJob(jobId), 720);
  } catch (error) {
    state.pollTimer = null;
    state.downloading = false;
    setDownloading(false);
    if (progressStage) progressStage.textContent = 'Download interrupted';
    if (downloadError) {
      downloadError.textContent = error.message || 'The download status was lost. Try again.';
      downloadError.hidden = false;
    }
  }
}

async function startDownload({ kind = 'video', mode, height } = {}) {
  if (!state.media || state.downloading) return;

  hideProgress();
  setHeroError('');
  setDownloading(true);
  if (progressPanel) progressPanel.hidden = false;
  if (progressStage) progressStage.textContent = 'Starting download';
  state.jobKind = kind;

  const body =
    kind === 'audio'
      ? { mediaId: state.media.mediaId, kind: 'audio' }
      : { mediaId: state.media.mediaId, kind: 'video', mode, height };

  try {
    const response = await fetch('/api/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const job = await response.json().catch(() => null);
    if (!response.ok || !job) {
      throw new Error(job?.error || 'The download could not be started.');
    }

    state.jobId = job.jobId;
    state.jobKind = kind;
    if (progressPanel) progressPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    state.pollTimer = setTimeout(() => pollJob(job.jobId), 350);
  } catch (error) {
    setDownloading(false);
    if (progressStage) progressStage.textContent = 'Download could not start';
    if (downloadError) {
      downloadError.textContent = error.message || 'The download could not be started.';
      downloadError.hidden = false;
    }
  }
}

if (downloadButton) {
  downloadButton.addEventListener('click', () => {
    const quality = currentQuality();
    if (!quality) return;
    startDownload({ kind: 'video', mode: state.mode, height: quality.height });
  });
}

if (audioOnlyButton) {
  audioOnlyButton.addEventListener('click', () => {
    startDownload({ kind: 'audio' });
  });
}

if (dockButton) {
  dockButton.addEventListener('click', () => {
    if (state.downloading) return;
    const quality = currentQuality();
    if (!quality) return;
    startDownload({ kind: 'video', mode: state.mode, height: quality.height });
  });
}

/* ------------------------------------------------------------------ */
/* Reset / new link                                                    */
/* ------------------------------------------------------------------ */

function resetToStart() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  state.media = null;
  state.mode = 'fidelity';
  state.selectedHeight = null;
  state.loading = false;
  state.downloading = false;
  state.jobId = null;

  if (workspace) workspace.hidden = true;
  if (resultShell) resultShell.hidden = true;
  if (loadingPanel) loadingPanel.hidden = true;
  if (heroError) heroError.hidden = true;
  if (workspaceError) workspaceError.hidden = true;
  if (urlInput) {
    urlInput.value = '';
    urlInput.focus({ preventScroll: true });
  }
  if (heroPreview) {
    heroPreview.src = HERO_IMAGE;
    heroPreview.alt = HERO_IMAGE_ALT;
  }
  if (heroQualityChip) heroQualityChip.textContent = 'Up to 8K';
  if (heroMediaTitle) heroMediaTitle.textContent = 'Cinematic. Intact.';
  setFetchLoading(false);
  hideProgress();
  updateDock();

  const hero = $('#download');
  hero?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.setTimeout(() => urlInput?.focus({ preventScroll: true }), 480);
}

if (newLinkButton) {
  newLinkButton.addEventListener('click', resetToStart);
}

/* ------------------------------------------------------------------ */
/* Reveal on scroll                                                    */
/* ------------------------------------------------------------------ */

document.documentElement.classList.add('js');

function setupReveals() {
  const revealNodes = $$('.reveal');
  if (!('IntersectionObserver' in window)) {
    revealNodes.forEach((node) => node.classList.add('in-view'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
  );

  revealNodes.forEach((node) => observer.observe(node));
}

/* ------------------------------------------------------------------ */
/* Init                                                                */
/* ------------------------------------------------------------------ */

makeWaveform($('#mini-wave'), 22, 24);
makeWaveform($('#large-wave'), 96, 112);
setupReveals();

if (urlInput) {
  urlInput.addEventListener('input', () => {
    if (!heroError.hidden) setHeroError('');
  });
}

// A small health check keeps the nav honest if the download engine is missing.
fetch('/api/health', { cache: 'no-store' })
  .then((response) => (response.ok ? response.json() : Promise.reject()))
  .then(() => {
    /* The default state is already "Engine online". */
  })
  .catch(() => {
    const status = $('.engine-status');
    if (status) {
      status.lastChild.textContent = 'Engine offline';
      status.style.color = 'rgba(255, 255, 255, 0.45)';
      const dot = $('.engine-dot', status);
      if (dot) dot.style.background = '#86868b';
    }
  });
