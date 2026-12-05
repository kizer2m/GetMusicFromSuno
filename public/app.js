/**
 * Get Music From Suno — Frontend Application Logic
 * Version: loaded dynamically from package.json via /api/version
 *
 * Handles: Suno API generation (Simple & Custom modes), polling with cancellation,
 *          session playlist & saved library management, local/proxied audio playback,
 *          WAV conversion pipeline, auto-save, modals, toasts, and persisted settings.
 */

(function () {
  'use strict';

  const PREFS_KEY = 'gms_prefs_v1';
  const MAX_POLL_ATTEMPTS = 75;      // 75 * 8s = ~10 minutes max per generation batch
  const POLL_INTERVAL_MS = 8000;
  const WAV_POLL_MAX_ATTEMPTS = 30;  // 30 * 10s = ~5 minutes
  const WAV_POLL_INTERVAL_MS = 10000;

  const DEFAULT_ART_SVG = `
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d="M9 18V5l12-2v13"/>
      <circle cx="6" cy="18" r="3"/>
      <circle cx="18" cy="16" r="3"/>
    </svg>`;

  const SMALL_ART_SVG = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d="M9 18V5l12-2v13"/>
      <circle cx="6" cy="18" r="3"/>
      <circle cx="18" cy="16" r="3"/>
    </svg>`;

  // ========== STATE ==========
  const state = {
    activeTab: 'session',       // 'session' | 'library'
    tracks: [],                 // Session tracks
    libraryTracks: [],          // Saved tracks from done/
    libraryFilter: '',
    playingSource: 'session',   // 'session' | 'library'
    currentUid: null,           // uid of currently loaded track
    isPlaying: false,
    isMuted: false,
    volume: 1,
    repeatMode: 'off',          // 'off' | 'all' | 'one'
    customMode: false,
    lastVocalSelection: { male: true, female: true },
    isGenerating: false,
    completed: 0,
    total: 0,
    activeTasks: [],
    sessionId: 0,               // incremented on full Reset
    generationRunId: 0,         // incremented on Start/Stop/Reset
    modalTrackUid: null,
    modalTrackSource: null,
  };

  let uidCounter = 1;
  let activeAbortController = null;
  const pendingTimers = new Set();

  const audio = new Audio();
  audio.volume = 1;
  audio.preload = 'metadata';

  // ========== DOM REFS ==========
  const $ = (sel) => document.querySelector(sel);

  const DOM = {
    // Header
    balanceBadge: $('#balance-badge'),
    balanceValue: $('#balance-value'),
    btnTheme: $('#btn-theme'),
    iconSun: $('#icon-sun'),
    iconMoon: $('#icon-moon'),
    // Tabs & Library
    tabSession: $('#tab-session'),
    tabLibrary: $('#tab-library'),
    sessionCount: $('#session-count'),
    libraryCount: $('#library-count'),
    btnRefreshLibrary: $('#btn-refresh-library'),
    trackCount: $('#track-count'),
    librarySearchBar: $('#library-search-bar'),
    librarySearchInput: $('#library-search-input'),
    librarySearchClear: $('#library-search-clear'),
    playlistContainer: $('#playlist-container'),
    playlistEmpty: $('#playlist-empty'),
    playlistEmptyTitle: $('#playlist-empty-title'),
    playlistEmptySub: $('#playlist-empty-sub'),
    playlistList: $('#playlist-list'),
    // Controls
    modeSimple: $('#mode-simple'),
    modeCustom: $('#mode-custom'),
    customFields: $('#custom-fields'),
    titleInput: $('#title-input'),
    styleInput: $('#style-input'),
    styleChips: $('#style-chips'),
    promptGroup: $('#prompt-group'),
    promptLabel: $('#prompt-label'),
    promptInput: $('#prompt-input'),
    songCount: $('#song-count'),
    countMinus: $('#count-minus'),
    countPlus: $('#count-plus'),
    btnGenerate: $('#btn-generate'),
    btnStop: $('#btn-stop'),
    btnReset: $('#btn-reset'),
    modelSelect: $('#model-select'),
    modelDropdown: $('#model-dropdown'),
    modelDropdownTrigger: $('#model-dropdown-trigger'),
    modelDropdownValue: $('#model-dropdown-value'),
    modelDropdownMenu: $('#model-dropdown-menu'),
    formatSelect: $('#format-select'),
    instrumentalCheck: $('#instrumental-check'),
    instrumentalToggle: $('#instrumental-toggle'),
    vocalGroup: $('#vocal-group'),
    vocalModeLabel: $('#vocal-mode-label'),
    vocalMaleCheck: $('#vocal-male-check'),
    vocalMaleToggle: $('#vocal-male-toggle'),
    vocalFemaleCheck: $('#vocal-female-check'),
    vocalFemaleToggle: $('#vocal-female-toggle'),
    // Progress
    progressCounter: $('#progress-counter'),
    progressBarFill: $('#progress-bar-fill'),
    progressStatus: $('#progress-status'),
    // Player
    btnPrev: $('#btn-prev'),
    btnPlay: $('#btn-play'),
    btnNext: $('#btn-next'),
    btnRewind: $('#btn-rewind'),
    btnForward: $('#btn-forward'),
    btnRepeat: $('#btn-repeat'),
    repeatOneBadge: $('#repeat-one-badge'),
    btnVolume: $('#btn-volume'),
    volumeSlider: $('#volume-slider'),
    iconPlay: $('#icon-play'),
    iconPause: $('#icon-pause'),
    iconVolumeOn: $('#icon-volume-on'),
    iconVolumeOff: $('#icon-volume-off'),
    playerTitle: $('#player-title'),
    playerSubtitle: $('#player-subtitle'),
    playerArt: $('#player-art'),
    playerCurrentTime: $('#player-current-time'),
    playerDuration: $('#player-duration'),
    formatBadge: $('#player-format-badge'),
    // Seek bar
    seekContainer: $('#seek-bar-container'),
    seekTrack: $('#seek-bar-track'),
    seekFill: $('#seek-bar-fill'),
    seekThumb: $('#seek-bar-thumb'),
    // Modal
    trackModal: $('#track-modal'),
    modalArt: $('#modal-art'),
    modalTitle: $('#modal-title'),
    modalBadges: $('#modal-badges'),
    modalClose: $('#modal-close'),
    modalBody: $('#modal-body'),
    modalCopyBtn: $('#modal-copy-btn'),
    modalReuseBtn: $('#modal-reuse-btn'),
    modalDownloadBtn: $('#modal-download-btn'),
    // Toasts
    toastContainer: $('#toast-container'),
  };

  let isSeeking = false;

  // ========== INIT ==========
  function init() {
    initTheme();
    loadPreferences();
    bindEvents();
    updateModeUI();
    updateInstrumentalUI();
    updateRepeatUI();
    updateVolumeUI();
    updateProgressUI();
    renderCurrentList();
    fetchBalance();
    fetchVersion();
    fetchLibrary();
  }

  // ========== PREFERENCES (localStorage) ==========
  function loadPreferences() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const prefs = JSON.parse(raw);

      if (prefs.model) selectModelByValue(prefs.model, false);
      if (prefs.format === 'wav' || prefs.format === 'mp3') {
        DOM.formatSelect.value = prefs.format;
      }
      if (
        prefs.lastVocalSelection &&
        typeof prefs.lastVocalSelection.male === 'boolean' &&
        typeof prefs.lastVocalSelection.female === 'boolean' &&
        (prefs.lastVocalSelection.male || prefs.lastVocalSelection.female)
      ) {
        state.lastVocalSelection = {
          male: prefs.lastVocalSelection.male,
          female: prefs.lastVocalSelection.female,
        };
      }
      if (typeof prefs.instrumental === 'boolean' && DOM.instrumentalCheck) {
        DOM.instrumentalCheck.checked = prefs.instrumental;
      }
      if (DOM.vocalMaleCheck && DOM.vocalFemaleCheck) {
        if (DOM.instrumentalCheck && DOM.instrumentalCheck.checked) {
          DOM.vocalMaleCheck.checked = false;
          DOM.vocalFemaleCheck.checked = false;
        } else {
          const savedMale = typeof prefs.vocalMale === 'boolean' ? prefs.vocalMale : state.lastVocalSelection.male;
          const savedFemale = typeof prefs.vocalFemale === 'boolean' ? prefs.vocalFemale : state.lastVocalSelection.female;
          if (!savedMale && !savedFemale) {
            DOM.vocalMaleCheck.checked = true;
            DOM.vocalFemaleCheck.checked = true;
          } else {
            DOM.vocalMaleCheck.checked = savedMale;
            DOM.vocalFemaleCheck.checked = savedFemale;
          }
          state.lastVocalSelection = {
            male: DOM.vocalMaleCheck.checked,
            female: DOM.vocalFemaleCheck.checked,
          };
        }
      }
      if (typeof prefs.customMode === 'boolean') {
        state.customMode = prefs.customMode;
      }
      if (typeof prefs.songCount === 'number' && prefs.songCount >= 1 && prefs.songCount <= 20) {
        DOM.songCount.value = String(prefs.songCount);
      }
      if (typeof prefs.volume === 'number' && prefs.volume >= 0 && prefs.volume <= 1) {
        state.volume = prefs.volume;
        audio.volume = prefs.volume;
        DOM.volumeSlider.value = String(prefs.volume);
      }
      if (prefs.repeatMode === 'off' || prefs.repeatMode === 'all' || prefs.repeatMode === 'one') {
        state.repeatMode = prefs.repeatMode;
      }
    } catch {
      // Ignore malformed storage
    }
  }

  function savePreferences() {
    try {
      const prefs = {
        model: DOM.modelSelect.value,
        format: DOM.formatSelect.value,
        instrumental: DOM.instrumentalCheck ? DOM.instrumentalCheck.checked : true,
        vocalMale: DOM.vocalMaleCheck ? DOM.vocalMaleCheck.checked : false,
        vocalFemale: DOM.vocalFemaleCheck ? DOM.vocalFemaleCheck.checked : false,
        lastVocalSelection: state.lastVocalSelection,
        customMode: state.customMode,
        songCount: Math.max(1, Math.min(20, parseInt(DOM.songCount.value, 10) || 1)),
        volume: state.volume,
        repeatMode: state.repeatMode,
      };
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors
    }
  }

  // ========== TIMERS & SESSION HELPERS ==========
  function scheduleTimer(fn, ms) {
    const id = setTimeout(() => {
      pendingTimers.delete(id);
      fn();
    }, ms);
    pendingTimers.add(id);
    return id;
  }

  function clearAllPendingTimers() {
    pendingTimers.forEach(id => clearTimeout(id));
    pendingTimers.clear();
  }

  function abortableDelay(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function nextUid(prefix = 'trk') {
    return `${prefix}_${Date.now()}_${uidCounter++}`;
  }

  function getListBySource(source) {
    return source === 'library' ? state.libraryTracks : state.tracks;
  }

  function findTrackByUid(uid, preferredSource = null) {
    if (preferredSource) {
      const list = getListBySource(preferredSource);
      const idx = list.findIndex(t => t.uid === uid);
      if (idx !== -1) return { track: list[idx], index: idx, source: preferredSource };
    }
    let idx = state.tracks.findIndex(t => t.uid === uid);
    if (idx !== -1) return { track: state.tracks[idx], index: idx, source: 'session' };
    idx = state.libraryTracks.findIndex(t => t.uid === uid);
    if (idx !== -1) return { track: state.libraryTracks[idx], index: idx, source: 'library' };
    return null;
  }

  // ========== VERSION & BALANCE ==========
  async function fetchVersion() {
    try {
      const res = await fetch('/api/version');
      const json = await res.json();
      if (json.version) {
        const badge = document.querySelector('.version-badge');
        if (badge) badge.textContent = `v${json.version}`;
      }
    } catch {
      // Ignore
    }
  }

  async function fetchBalance(showToastOnManual = false) {
    try {
      const res = await fetch('/api/balance');
      const json = await res.json();
      if (json.success && json.data !== undefined && json.data !== null) {
        const credits = typeof json.data === 'number' ? json.data : (json.data.credits ?? 'N/A');
        DOM.balanceValue.textContent = credits !== 'N/A' ? `${credits} credits` : 'N/A';
        if (showToastOnManual) showToast(`Balance updated: ${DOM.balanceValue.textContent}`, 'info');
      } else {
        DOM.balanceValue.textContent = 'N/A';
      }
    } catch {
      DOM.balanceValue.textContent = 'Offline';
    }
  }

  // ========== LIBRARY (done/ folder) ==========
  async function fetchLibrary(showFeedback = false) {
    if (DOM.btnRefreshLibrary) DOM.btnRefreshLibrary.classList.add('spinning');
    try {
      const res = await fetch('/api/saved-tracks');
      const json = await res.json();
      if (json.success && Array.isArray(json.files)) {
        // Preserve uid for currently playing library track if still present
        const prevUidMap = new Map(state.libraryTracks.map(t => [t.filename, t.uid]));
        state.libraryTracks = json.files.map(f => ({
          uid: prevUidMap.get(f.filename) || nextUid('lib'),
          id: f.audioId || f.filename,
          filename: f.filename,
          savedFilename: f.filename,
          title: f.title || f.filename,
          prompt: f.prompt || '',
          style: f.style || '',
          lyrics: f.lyrics || '',
          duration: f.duration || null,
          imageUrl: f.imageUrl || null,
          model: f.model || null,
          instrumental: f.instrumental,
          vocalGender: f.vocalGender || null,
          format: f.format || 'wav',
          wavStatus: f.format === 'wav' ? 'ready' : 'idle',
          wavReady: f.format === 'wav',
          status: 'success',
          saved: true,
          sizeMB: f.sizeMB,
          createdAt: f.createdAt || f.modified,
          audioUrl: `/api/local-audio/${encodeURIComponent(f.filename)}`,
          isLocal: true,
        }));
        updateTabCounts();
        if (state.activeTab === 'library') {
          renderCurrentList();
        }
        if (showFeedback) {
          showToast(`Library synced (${state.libraryTracks.length} track${state.libraryTracks.length !== 1 ? 's' : ''})`, 'info');
        }
      }
    } catch {
      if (showFeedback) showToast('Failed to refresh library', 'error');
    } finally {
      if (DOM.btnRefreshLibrary) DOM.btnRefreshLibrary.classList.remove('spinning');
    }
  }

  function getFilteredLibraryTracks() {
    const q = state.libraryFilter.trim().toLowerCase();
    if (!q) return state.libraryTracks;
    return state.libraryTracks.filter(t =>
      (t.title && t.title.toLowerCase().includes(q)) ||
      (t.prompt && t.prompt.toLowerCase().includes(q)) ||
      (t.style && t.style.toLowerCase().includes(q)) ||
      (t.filename && t.filename.toLowerCase().includes(q))
    );
  }

  // ========== MODEL DROPDOWN HELPER ==========
  function selectModelByValue(value, persist = true) {
    const item = DOM.modelDropdownMenu.querySelector(`[data-value="${CSS.escape(value)}"]`);
    if (!item) return;
    const label = item.querySelector('.model-item-label').textContent;
    DOM.modelSelect.value = value;
    DOM.modelDropdownValue.textContent = label;
    DOM.modelDropdownMenu.querySelectorAll('.model-dropdown-item').forEach(i => i.classList.remove('selected'));
    item.classList.add('selected');
    if (persist) savePreferences();
  }

  // ========== EVENTS ==========
  function bindEvents() {
    // Balance refresh on click
    DOM.balanceBadge.addEventListener('click', () => fetchBalance(true));

    // Tabs: Session vs Library
    DOM.tabSession.addEventListener('click', () => switchTab('session'));
    DOM.tabLibrary.addEventListener('click', () => switchTab('library'));
    DOM.btnRefreshLibrary.addEventListener('click', () => fetchLibrary(true));

    // Library search
    DOM.librarySearchInput.addEventListener('input', () => {
      state.libraryFilter = DOM.librarySearchInput.value;
      DOM.librarySearchClear.classList.toggle('hidden', !state.libraryFilter);
      if (state.activeTab === 'library') renderCurrentList();
    });
    DOM.librarySearchClear.addEventListener('click', () => {
      state.libraryFilter = '';
      DOM.librarySearchInput.value = '';
      DOM.librarySearchClear.classList.add('hidden');
      renderCurrentList();
      DOM.librarySearchInput.focus();
    });

    // Mode switch (Simple / Custom)
    DOM.modeSimple.addEventListener('click', () => setCustomMode(false));
    DOM.modeCustom.addEventListener('click', () => setCustomMode(true));

    // Style preset chips
    DOM.styleChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.style-chip');
      if (!chip) return;
      const tag = chip.dataset.tag;
      if (!tag) return;
      const current = DOM.styleInput.value
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const existsIdx = current.findIndex(s => s.toLowerCase() === tag.toLowerCase());
      if (existsIdx !== -1) {
        current.splice(existsIdx, 1);
      } else {
        current.push(tag);
      }
      DOM.styleInput.value = current.join(', ');
      syncStyleChipsUI();
    });

    DOM.styleInput.addEventListener('input', syncStyleChipsUI);

    // Ctrl+Enter shortcut in form inputs
    [DOM.promptInput, DOM.styleInput, DOM.titleInput].forEach(el => {
      el.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          if (!state.isGenerating) startGeneration();
        }
      });
    });

    // Count +/-
    DOM.countMinus.addEventListener('click', () => {
      const v = parseInt(DOM.songCount.value, 10) || 1;
      if (v > 1) {
        DOM.songCount.value = String(v - 1);
        savePreferences();
      }
    });
    DOM.countPlus.addEventListener('click', () => {
      const v = parseInt(DOM.songCount.value, 10) || 1;
      if (v < 20) {
        DOM.songCount.value = String(v + 1);
        savePreferences();
      }
    });
    DOM.songCount.addEventListener('change', () => {
      const clamped = Math.max(1, Math.min(20, parseInt(DOM.songCount.value, 10) || 1));
      DOM.songCount.value = String(clamped);
      savePreferences();
    });

    // Instrumental & Vocal Gender toggles
    if (DOM.instrumentalCheck) {
      DOM.instrumentalCheck.addEventListener('change', () => {
        if (DOM.instrumentalCheck.checked) {
          if (DOM.vocalMaleCheck && DOM.vocalFemaleCheck) {
            if (DOM.vocalMaleCheck.checked || DOM.vocalFemaleCheck.checked) {
              state.lastVocalSelection = {
                male: DOM.vocalMaleCheck.checked,
                female: DOM.vocalFemaleCheck.checked,
              };
            }
            DOM.vocalMaleCheck.checked = false;
            DOM.vocalFemaleCheck.checked = false;
          }
        } else if (DOM.vocalMaleCheck && DOM.vocalFemaleCheck) {
          const restoreMale = state.lastVocalSelection?.male ?? true;
          const restoreFemale = state.lastVocalSelection?.female ?? true;
          DOM.vocalMaleCheck.checked = restoreMale || !restoreFemale;
          DOM.vocalFemaleCheck.checked = restoreFemale || !restoreMale;
        }
        updateInstrumentalUI();
        updateModeUI();
        savePreferences();
      });
    }

    const onVocalToggleChange = () => {
      if (!DOM.vocalMaleCheck || !DOM.vocalFemaleCheck || !DOM.instrumentalCheck) return;
      const isMale = DOM.vocalMaleCheck.checked;
      const isFemale = DOM.vocalFemaleCheck.checked;
      if (isMale || isFemale) {
        DOM.instrumentalCheck.checked = false;
        state.lastVocalSelection = { male: isMale, female: isFemale };
      } else {
        DOM.instrumentalCheck.checked = true;
      }
      updateInstrumentalUI();
      updateModeUI();
      savePreferences();
    };

    if (DOM.vocalMaleCheck) DOM.vocalMaleCheck.addEventListener('change', onVocalToggleChange);
    if (DOM.vocalFemaleCheck) DOM.vocalFemaleCheck.addEventListener('change', onVocalToggleChange);

    // Format change
    DOM.formatSelect.addEventListener('change', savePreferences);

    // Generate / Stop / Reset
    DOM.btnGenerate.addEventListener('click', startGeneration);
    DOM.btnStop.addEventListener('click', stopGeneration);
    DOM.btnReset.addEventListener('click', resetAll);

    // Theme toggle
    DOM.btnTheme.addEventListener('click', toggleTheme);

    // Model tooltip popup appended to body (avoids backdrop-filter clipping)
    const tooltipEl = document.createElement('div');
    tooltipEl.className = 'model-tooltip-popup';
    document.body.appendChild(tooltipEl);

    const hideModelTooltip = () => tooltipEl.classList.remove('visible');

    // Custom model dropdown
    DOM.modelDropdownTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = DOM.modelDropdown.classList.toggle('open');
      if (!isOpen) hideModelTooltip();
    });

    DOM.modelDropdownMenu.querySelectorAll('.model-dropdown-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        selectModelByValue(item.dataset.value, true);
        DOM.modelDropdown.classList.remove('open');
        hideModelTooltip();
      });
    });

    document.addEventListener('click', (e) => {
      if (!DOM.modelDropdown.contains(e.target)) {
        DOM.modelDropdown.classList.remove('open');
        hideModelTooltip();
      }
    });

    DOM.modelDropdownMenu.addEventListener('scroll', hideModelTooltip);

    DOM.modelDropdownMenu.querySelectorAll('.model-dropdown-item').forEach(item => {
      item.addEventListener('mouseenter', () => {
        const desc = item.dataset.tooltip;
        if (!desc) return;

        tooltipEl.textContent = desc;
        tooltipEl.classList.add('visible');

        const menuRect = DOM.modelDropdownMenu.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        const tooltipW = tooltipEl.offsetWidth;
        const tooltipH = tooltipEl.offsetHeight;

        let left = menuRect.right + 12;
        let arrowSide = 'left';

        if (left + tooltipW > window.innerWidth - 10) {
          left = menuRect.left - tooltipW - 12;
          arrowSide = 'right';
        }

        let top = itemRect.top + (itemRect.height / 2) - (tooltipH / 2);
        if (top < 10) top = 10;
        if (top + tooltipH > window.innerHeight - 10) {
          top = window.innerHeight - tooltipH - 10;
        }

        tooltipEl.style.left = left + 'px';
        tooltipEl.style.top = top + 'px';
        tooltipEl.className = 'model-tooltip-popup visible arrow-' + arrowSide;
      });

      item.addEventListener('mouseleave', hideModelTooltip);
    });

    // Delegated Playlist Events (prevents listener leaks on re-renders)
    DOM.playlistList.addEventListener('click', onPlaylistClick);
    DOM.playlistList.addEventListener('dblclick', onPlaylistDblClick);

    // Player controls
    DOM.btnPlay.addEventListener('click', togglePlay);
    DOM.btnPrev.addEventListener('click', prevTrack);
    DOM.btnNext.addEventListener('click', () => nextTrack(true));
    DOM.btnRepeat.addEventListener('click', cycleRepeatMode);
    DOM.btnVolume.addEventListener('click', toggleMute);
    DOM.volumeSlider.addEventListener('input', onVolumeChange);

    DOM.btnRewind.addEventListener('click', () => {
      if (isFinite(audio.duration)) audio.currentTime = Math.max(0, audio.currentTime - 10);
    });
    DOM.btnForward.addEventListener('click', () => {
      if (isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
    });

    // Seek bar — Pointer Events (works smoothly for mouse & touch)
    DOM.seekContainer.addEventListener('pointerdown', onSeekStart);
    window.addEventListener('pointermove', onSeekMove);
    window.addEventListener('pointerup', onSeekEnd);
    window.addEventListener('pointercancel', onSeekEnd);

    // Audio native events (keeps UI synced even with OS media keys)
    audio.addEventListener('play', () => {
      state.isPlaying = true;
      updatePlayPauseIcon();
      syncActiveRowUI();
    });
    audio.addEventListener('pause', () => {
      state.isPlaying = false;
      updatePlayPauseIcon();
      syncActiveRowUI();
    });
    audio.addEventListener('timeupdate', updateSeek);
    audio.addEventListener('loadedmetadata', () => {
      DOM.playerDuration.textContent = formatTime(audio.duration);
      // Fill duration if track metadata did not include it
      const found = findTrackByUid(state.currentUid, state.playingSource);
      if (found && !found.track.duration && isFinite(audio.duration)) {
        found.track.duration = audio.duration;
        updateSingleTrackRow(found.track.uid, found.source);
      }
    });
    audio.addEventListener('ended', onAudioEnded);
    audio.addEventListener('error', () => {
      if (!audio.src) return;
      state.isPlaying = false;
      updatePlayPauseIcon();
      showToast('Failed to load audio stream', 'error');
    });

    // Modal events
    DOM.modalClose.addEventListener('click', closeTrackModal);
    DOM.trackModal.addEventListener('click', (e) => {
      if (e.target === DOM.trackModal) closeTrackModal();
    });
    DOM.modalCopyBtn.addEventListener('click', copyModalText);
    DOM.modalReuseBtn.addEventListener('click', () => {
      const found = findTrackByUid(state.modalTrackUid, state.modalTrackSource);
      if (found) {
        reuseTrackSettings(found.track);
        closeTrackModal();
      }
    });
    DOM.modalDownloadBtn.addEventListener('click', () => {
      const found = findTrackByUid(state.modalTrackUid, state.modalTrackSource);
      if (found) downloadTrack(found.track);
    });

    // Global keyboard shortcuts
    document.addEventListener('keydown', onGlobalKeyDown);
  }

  function onGlobalKeyDown(e) {
    if (e.key === 'Escape') {
      if (!DOM.trackModal.classList.contains('hidden')) {
        closeTrackModal();
        return;
      }
      if (DOM.modelDropdown.classList.contains('open')) {
        DOM.modelDropdown.classList.remove('open');
        return;
      }
    }

    const tag = (e.target.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      if (isFinite(audio.duration)) {
        e.preventDefault();
        audio.currentTime = Math.max(0, audio.currentTime - 10);
      }
    } else if (e.key === 'ArrowRight') {
      if (isFinite(audio.duration)) {
        e.preventDefault();
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setVolume(Math.min(1, +(state.volume + 0.1).toFixed(2)));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setVolume(Math.max(0, +(state.volume - 0.1).toFixed(2)));
    } else if (e.key === 'm' || e.key === 'M') {
      toggleMute();
    }
  }

  // ========== TABS & MODE UI ==========
  function switchTab(tab) {
    state.activeTab = tab;
    const isLibrary = tab === 'library';
    DOM.tabSession.classList.toggle('active', !isLibrary);
    DOM.tabLibrary.classList.toggle('active', isLibrary);
    DOM.tabSession.setAttribute('aria-selected', String(!isLibrary));
    DOM.tabLibrary.setAttribute('aria-selected', String(isLibrary));
    DOM.btnRefreshLibrary.classList.toggle('hidden', !isLibrary);
    DOM.librarySearchBar.classList.toggle('hidden', !isLibrary);

    if (isLibrary && state.libraryTracks.length === 0) {
      fetchLibrary(false);
    }
    renderCurrentList();
  }

  function setCustomMode(enabled) {
    state.customMode = Boolean(enabled);
    updateModeUI();
    savePreferences();
  }

  function updateModeUI() {
    DOM.modeSimple.classList.toggle('active', !state.customMode);
    DOM.modeCustom.classList.toggle('active', state.customMode);
    DOM.customFields.classList.toggle('hidden', !state.customMode);

    const isInstr = DOM.instrumentalCheck ? DOM.instrumentalCheck.checked : true;

    if (state.customMode) {
      if (isInstr) {
        DOM.promptLabel.innerHTML = 'Prompt / Notes <span class="label-optional">(optional for instrumental)</span>';
        DOM.promptInput.placeholder = 'Optional mood, structure, or instrument hints...';
      } else {
        DOM.promptLabel.textContent = 'Lyrics';
        DOM.promptInput.placeholder = '[Verse 1]\nWrite your custom lyrics here...\n\n[Chorus]\nCatchy hook for the chorus...';
      }
    } else {
      DOM.promptLabel.textContent = 'Prompt';
      DOM.promptInput.placeholder = 'Describe the music you want to create...\ne.g. Energetic synthwave track with retro vibes and pulsing bass';
    }
    syncStyleChipsUI();
  }

  function syncStyleChipsUI() {
    const activeTags = new Set(
      DOM.styleInput.value
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
    );
    DOM.styleChips.querySelectorAll('.style-chip').forEach(chip => {
      const tag = (chip.dataset.tag || '').toLowerCase();
      chip.classList.toggle('active', activeTags.has(tag));
    });
  }

  function updateInstrumentalUI() {
    if (!DOM.instrumentalCheck || !DOM.instrumentalToggle) return;
    const isInstr = DOM.instrumentalCheck.checked;
    const isMale = DOM.vocalMaleCheck ? DOM.vocalMaleCheck.checked : false;
    const isFemale = DOM.vocalFemaleCheck ? DOM.vocalFemaleCheck.checked : false;

    DOM.instrumentalToggle.classList.toggle('checked', isInstr);
    if (DOM.vocalMaleToggle) DOM.vocalMaleToggle.classList.toggle('checked', !isInstr && isMale);
    if (DOM.vocalFemaleToggle) DOM.vocalFemaleToggle.classList.toggle('checked', !isInstr && isFemale);
    if (DOM.vocalGroup) DOM.vocalGroup.classList.toggle('is-instrumental', isInstr);

    if (DOM.vocalModeLabel) {
      let hint = 'Off';
      if (!isInstr) {
        if (isMale && isFemale) hint = 'Random';
        else if (isMale) hint = 'Male';
        else if (isFemale) hint = 'Female';
      }
      DOM.vocalModeLabel.innerHTML = `Vocals <span class="vocal-mode-hint">${hint}</span>`;
    }
  }

  function shakeField(el) {
    el.focus();
    el.classList.remove('shake');
    void el.offsetWidth; // restart animation
    el.classList.add('shake');
    setTimeout(() => el.classList.remove('shake'), 450);
  }

  // ========== SEEK BAR (Pointer Events) ==========
  function getSeekPercent(e) {
    const rect = DOM.seekTrack.getBoundingClientRect();
    if (!rect.width) return 0;
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    return x / rect.width;
  }

  function onSeekStart(e) {
    if (!isFinite(audio.duration) || audio.duration <= 0) return;
    isSeeking = true;
    DOM.seekContainer.classList.add('dragging');
    if (DOM.seekContainer.setPointerCapture) {
      try { DOM.seekContainer.setPointerCapture(e.pointerId); } catch {}
    }
    const pct = getSeekPercent(e);
    audio.currentTime = pct * audio.duration;
    setSeekPosition(pct * 100);
  }

  function onSeekMove(e) {
    if (!isSeeking || !isFinite(audio.duration) || audio.duration <= 0) return;
    const pct = getSeekPercent(e);
    audio.currentTime = pct * audio.duration;
    setSeekPosition(pct * 100);
  }

  function onSeekEnd() {
    if (!isSeeking) return;
    isSeeking = false;
    DOM.seekContainer.classList.remove('dragging');
  }

  function setSeekPosition(pct) {
    const clamped = Math.max(0, Math.min(100, pct || 0));
    DOM.seekFill.style.width = clamped + '%';
    DOM.seekThumb.style.left = clamped + '%';
    DOM.playerCurrentTime.textContent = formatTime(audio.currentTime);
  }

  // ========== VOLUME & REPEAT ==========
  function onVolumeChange() {
    setVolume(parseFloat(DOM.volumeSlider.value));
  }

  function setVolume(val) {
    const clamped = Math.max(0, Math.min(1, isNaN(val) ? 1 : val));
    state.volume = clamped;
    audio.volume = clamped;
    if (clamped > 0 && state.isMuted) {
      state.isMuted = false;
      audio.muted = false;
    } else if (clamped === 0) {
      state.isMuted = true;
      audio.muted = true;
    }
    updateVolumeUI();
    savePreferences();
  }

  function toggleMute() {
    if (state.isMuted && state.volume === 0) {
      state.volume = 0.7;
      audio.volume = 0.7;
    }
    state.isMuted = !state.isMuted;
    audio.muted = state.isMuted;
    updateVolumeUI();
  }

  function updateVolumeUI() {
    const effectiveMuted = state.isMuted || state.volume === 0;
    DOM.iconVolumeOn.classList.toggle('hidden', effectiveMuted);
    DOM.iconVolumeOff.classList.toggle('hidden', !effectiveMuted);
    DOM.btnVolume.classList.toggle('muted', effectiveMuted);
    DOM.volumeSlider.value = String(effectiveMuted ? 0 : state.volume);
  }

  function cycleRepeatMode() {
    const order = ['off', 'all', 'one'];
    const idx = order.indexOf(state.repeatMode);
    state.repeatMode = order[(idx + 1) % order.length];
    updateRepeatUI();
    savePreferences();
    const labels = { off: 'Repeat: Off', all: 'Repeat: Playlist', one: 'Repeat: Single Track' };
    showToast(labels[state.repeatMode], 'info', 1800);
  }

  function updateRepeatUI() {
    const active = state.repeatMode !== 'off';
    DOM.btnRepeat.classList.toggle('active', active);
    DOM.repeatOneBadge.classList.toggle('hidden', state.repeatMode !== 'one');
    const titles = { off: 'Repeat: Off', all: 'Repeat: All', one: 'Repeat: One' };
    DOM.btnRepeat.title = titles[state.repeatMode];
  }

  // ========== GENERATION ==========
  function setGeneratingUI(active) {
    state.isGenerating = active;
    DOM.btnGenerate.classList.toggle('hidden', active);
    DOM.btnGenerate.disabled = active;
    DOM.btnStop.classList.toggle('hidden', !active);
  }

  async function startGeneration() {
    const prompt = DOM.promptInput.value.trim();
    const style = DOM.styleInput.value.trim();
    const title = DOM.titleInput.value.trim();
    const instrumental = DOM.instrumentalCheck ? DOM.instrumentalCheck.checked : true;
    const vocalMale = DOM.vocalMaleCheck ? DOM.vocalMaleCheck.checked : false;
    const vocalFemale = DOM.vocalFemaleCheck ? DOM.vocalFemaleCheck.checked : false;

    if (state.customMode) {
      if (!style) {
        shakeField(DOM.styleInput);
        showToast('Enter a Style / Genre for Custom Mode', 'warn');
        return;
      }
      if (!instrumental && !prompt) {
        shakeField(DOM.promptInput);
        showToast('Enter Lyrics or enable Instrumental', 'warn');
        return;
      }
    } else if (!prompt) {
      shakeField(DOM.promptInput);
      return;
    }

    // Switch to Session tab so user sees incoming tracks immediately
    if (state.activeTab !== 'session') {
      switchTab('session');
    }

    const count = Math.max(1, Math.min(20, parseInt(DOM.songCount.value, 10) || 1));
    const model = DOM.modelSelect.value;
    const format = DOM.formatSelect.value;

    const runId = ++state.generationRunId;
    const sessionSnapshot = state.sessionId;
    if (activeAbortController) activeAbortController.abort();
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;

    setGeneratingUI(true);
    state.completed = 0;
    state.total = count;
    state.activeTasks = [];
    updateProgressUI();
    setStatus('Starting generation...');

    let failedQueueCount = 0;

    for (let i = 0; i < count; i++) {
      if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId || signal.aborted) {
        return;
      }

      try {
        let songVocalGender = null;
        let vocalRandom = false;
        if (!instrumental) {
          if (vocalMale && vocalFemale) {
            songVocalGender = Math.random() < 0.5 ? 'm' : 'f';
            vocalRandom = true;
          } else if (vocalMale) {
            songVocalGender = 'm';
          } else if (vocalFemale) {
            songVocalGender = 'f';
          }
        }

        const bodyPayload = {
          prompt,
          customMode: state.customMode,
          model,
          instrumental,
        };
        if (songVocalGender) {
          bodyPayload.vocalGender = songVocalGender;
          bodyPayload.vocalRandom = vocalRandom;
        }
        if (state.customMode) {
          if (title) bodyPayload.title = title;
          if (style) bodyPayload.style = style;
        }

        const res = await fetch('/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
          signal,
        });
        const json = await res.json();

        if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId) return;

        if (json.success && json.taskId) {
          const track = {
            uid: nextUid('ses'),
            id: Date.now() + '_' + i,
            taskId: json.taskId,
            parentTaskId: json.taskId,
            title: (state.customMode && title) ? title : `Song #${state.tracks.length + 1}`,
            prompt: prompt || style,
            style: style || '',
            status: 'pending',
            audioUrl: null,
            imageUrl: null,
            lyrics: null,
            duration: null,
            model,
            saved: false,
            savedFilename: null,
            format,
            wavStatus: 'idle', // 'idle' | 'converting' | 'ready' | 'fallback'
            wavReady: false,
            version: 'V1',
            instrumental,
            vocalGender: json.vocalGender || songVocalGender,
            errorMsg: null,
          };
          state.tracks.push(track);
          state.activeTasks.push(json.taskId);
          updateTabCounts();
          if (state.activeTab === 'session') {
            appendTrackRow(track, state.tracks.length - 1, 'session');
          }
          const vocalSuffix = songVocalGender
            ? ` (${songVocalGender === 'm' ? 'Male' : 'Female'}${vocalRandom ? ' · random' : ''})`
            : '';
          setStatus(`Queued ${i + 1}/${count}${vocalSuffix}...`);
        } else {
          failedQueueCount++;
          const errMsg = json.error || 'Unknown error';
          setStatus(`Error on song ${i + 1}: ${errMsg}`);
          showToast(`Song #${i + 1}: ${errMsg}`, 'error', 5000);
        }
      } catch (err) {
        if (err.name === 'AbortError' || runId !== state.generationRunId) return;
        failedQueueCount++;
        setStatus(`Network error on song ${i + 1}`);
        showToast(`Network error queuing song #${i + 1}`, 'error');
      }

      if (i < count - 1) {
        await abortableDelay(1500, signal);
      }
    }

    if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId) return;

    if (state.activeTasks.length === 0) {
      setGeneratingUI(false);
      setStatus(failedQueueCount > 0 ? 'Failed to queue tracks.' : 'Ready');
      return;
    }

    pollAllTasks(runId, sessionSnapshot, signal);
  }

  function stopGeneration() {
    if (!state.isGenerating) return;
    state.generationRunId++;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    state.activeTasks = [];
    setGeneratingUI(false);
    setStatus(`Stopped (${state.completed}/${state.total} completed).`);
    showToast('Generation stopped. Queued tasks already on Suno may finish on server.', 'warn', 4500);
  }

  async function pollAllTasks(runId, sessionSnapshot, signal) {
    setStatus('Generating music...');
    let attempt = 0;

    while (state.activeTasks.length > 0 && attempt < MAX_POLL_ATTEMPTS) {
      if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId || signal.aborted) {
        return;
      }

      attempt++;
      const stillActive = [];

      for (const taskId of state.activeTasks) {
        if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId || signal.aborted) {
          return;
        }

        try {
          const res = await fetch(`/api/status/${encodeURIComponent(taskId)}`, { signal });
          const json = await res.json();

          if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId) return;

          if (json.success && json.data) {
            const { status, response, errorMessage, errorCode } = json.data;
            const mainTrack = state.tracks.find(t => t.taskId === taskId);
            if (!mainTrack) continue;

            if (status === 'SUCCESS' || status === 'FIRST_SUCCESS') {
              const sunoData = response?.sunoData;
              const wasAlreadyDone = mainTrack.status === 'success';

              if (sunoData && sunoData.length > 0) {
                const first = sunoData[0];

                // Update V1 track
                mainTrack.status = 'success';
                mainTrack.audioUrl = first.audioUrl || first.streamAudioUrl || mainTrack.audioUrl;
                mainTrack.imageUrl = first.imageUrl || first.sourceImageUrl || mainTrack.imageUrl;
                mainTrack.title = first.title || mainTrack.title;
                mainTrack.lyrics = first.prompt || first.lyric || mainTrack.lyrics;
                mainTrack.style = first.tags || mainTrack.style;
                mainTrack.duration = typeof first.duration === 'number' ? first.duration : mainTrack.duration;
                mainTrack.id = first.id || mainTrack.id;
                if (!mainTrack.version) mainTrack.version = 'V1';
                updateSingleTrackRow(mainTrack.uid, 'session');

                // Create OR update additional tracks (fixes stuck V2 after FIRST_SUCCESS!)
                for (let si = 1; si < sunoData.length; si++) {
                  const extra = sunoData[si];
                  const subTaskId = `${taskId}_sub_${si}`;
                  let extraTrack = state.tracks.find(
                    t => t.taskId === subTaskId || (extra.id && t.id === extra.id && t.uid !== mainTrack.uid)
                  );

                  if (!extraTrack) {
                    extraTrack = {
                      uid: nextUid('ses'),
                      id: extra.id || `${Date.now()}_extra_${si}`,
                      taskId: subTaskId,
                      parentTaskId: taskId,
                      title: extra.title || `${mainTrack.title}`,
                      prompt: extra.prompt || mainTrack.prompt,
                      style: extra.tags || mainTrack.style,
                      status: (extra.audioUrl || extra.streamAudioUrl) ? 'success' : 'generating',
                      audioUrl: extra.audioUrl || extra.streamAudioUrl || null,
                      imageUrl: extra.imageUrl || extra.sourceImageUrl || null,
                      lyrics: extra.prompt || extra.lyric || null,
                      duration: typeof extra.duration === 'number' ? extra.duration : null,
                      model: mainTrack.model,
                      saved: false,
                      savedFilename: null,
                      format: mainTrack.format,
                      wavStatus: 'idle',
                      wavReady: false,
                      version: `V${si + 1}`,
                      instrumental: mainTrack.instrumental,
                      vocalGender: mainTrack.vocalGender || null,
                      errorMsg: null,
                    };
                    state.tracks.push(extraTrack);
                    updateTabCounts();
                    if (state.activeTab === 'session') {
                      appendTrackRow(extraTrack, state.tracks.length - 1, 'session');
                    }
                  } else {
                    // Update existing V2 track as final audioUrl/duration/title arrive
                    extraTrack.id = extra.id || extraTrack.id;
                    extraTrack.title = extra.title || extraTrack.title;
                    extraTrack.audioUrl = extra.audioUrl || extra.streamAudioUrl || extraTrack.audioUrl;
                    extraTrack.imageUrl = extra.imageUrl || extra.sourceImageUrl || extraTrack.imageUrl;
                    extraTrack.lyrics = extra.prompt || extra.lyric || extraTrack.lyrics;
                    extraTrack.style = extra.tags || extraTrack.style;
                    extraTrack.duration = typeof extra.duration === 'number' ? extra.duration : extraTrack.duration;
                    if (extraTrack.audioUrl) extraTrack.status = 'success';
                    updateSingleTrackRow(extraTrack.uid, 'session');
                  }
                }

                // === SAVE / WAV LOGIC ===
                const familyTracks = state.tracks.filter(t => t.parentTaskId === taskId);

                if (status === 'SUCCESS') {
                  if (mainTrack.format === 'wav') {
                    familyTracks.forEach((t, offset) => {
                      if (!t._wavRequested && t.audioUrl) {
                        t._wavRequested = true;
                        t.wavStatus = 'converting';
                        updateSingleTrackRow(t.uid, 'session');
                        const delayMs = 15000 + offset * 2500;
                        scheduleTimer(() => {
                          requestWavConversion(t.uid, taskId, sessionSnapshot);
                        }, delayMs);
                      }
                    });
                  } else {
                    familyTracks.forEach((t) => {
                      if (!t.saved && !t._saving && t.audioUrl) {
                        t._saving = true;
                        autoSaveTrack(t.uid, sessionSnapshot);
                      }
                    });
                  }
                } else if (status === 'FIRST_SUCCESS') {
                  if (mainTrack.format !== 'wav' && !mainTrack.saved && !mainTrack._saving && mainTrack.audioUrl) {
                    mainTrack._saving = true;
                    autoSaveTrack(mainTrack.uid, sessionSnapshot);
                  }
                  stillActive.push(taskId);
                }
              } else {
                mainTrack.status = 'success';
                updateSingleTrackRow(mainTrack.uid, 'session');
              }

              if (!wasAlreadyDone) {
                state.completed++;
                updateProgressUI();
              }
            } else if (status === 'TEXT_SUCCESS') {
              const sunoData = response?.sunoData;
              if (sunoData && sunoData.length > 0) {
                const first = sunoData[0];
                mainTrack.title = first.title || mainTrack.title;
                mainTrack.imageUrl = first.imageUrl || first.sourceImageUrl || mainTrack.imageUrl;
                mainTrack.style = first.tags || mainTrack.style;
                if (first.streamAudioUrl) mainTrack.audioUrl = first.streamAudioUrl;
              }
              mainTrack.status = 'generating';
              updateSingleTrackRow(mainTrack.uid, 'session');
              stillActive.push(taskId);
            } else if (
              status === 'CREATE_TASK_FAILED' ||
              status === 'GENERATE_AUDIO_FAILED' ||
              status === 'SENSITIVE_WORD_ERROR' ||
              status === 'CALLBACK_EXCEPTION'
            ) {
              mainTrack.status = 'failed';
              mainTrack.errorMsg = errorMessage || status;
              state.completed++;
              updateSingleTrackRow(mainTrack.uid, 'session');
              updateProgressUI();
              showToast(`Generation failed (${status}): ${errorMessage || errorCode || 'check prompt'}`, 'error', 6000);
            } else {
              mainTrack.status = 'generating';
              updateSingleTrackRow(mainTrack.uid, 'session');
              stillActive.push(taskId);
            }
          } else {
            stillActive.push(taskId);
          }
        } catch (err) {
          if (err.name === 'AbortError' || runId !== state.generationRunId) return;
          stillActive.push(taskId);
        }
      }

      state.activeTasks = stillActive;

      if (stillActive.length > 0) {
        await abortableDelay(POLL_INTERVAL_MS, signal);
      }
    }

    if (runId !== state.generationRunId || sessionSnapshot !== state.sessionId) return;

    // Handle polling timeout gracefully
    if (state.activeTasks.length > 0) {
      state.activeTasks.forEach(taskId => {
        const t = state.tracks.find(tr => tr.taskId === taskId);
        if (t && t.status !== 'success') {
          t.status = 'failed';
          t.errorMsg = 'Polling timed out';
          updateSingleTrackRow(t.uid, 'session');
        }
      });
      state.activeTasks = [];
      showToast('Some tracks timed out while waiting for Suno API', 'warn', 5000);
    }

    setGeneratingUI(false);
    setStatus(`Done! ${state.completed}/${state.total} completed.`);
    fetchBalance();
  }

  // ========== AUTO-SAVE ==========
  async function autoSaveTrack(trackUid, sessionSnapshot) {
    if (sessionSnapshot !== state.sessionId) return;
    const found = findTrackByUid(trackUid, 'session');
    if (!found) return;
    const track = found.track;
    if (!track.audioUrl || track.saved) return;

    const saveFormat = track.wavReady ? 'wav' : (track.format || 'mp3');

    try {
      const res = await fetch('/api/save-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: track.audioUrl,
          title: track.title,
          id: track.id,
          taskId: track.parentTaskId || track.taskId,
          format: saveFormat,
          version: track.version || 'V1',
          prompt: track.prompt,
          style: track.style,
          lyrics: track.lyrics,
          duration: track.duration,
          imageUrl: track.imageUrl,
          model: track.model,
          instrumental: track.instrumental,
          vocalGender: track.vocalGender || null,
        }),
      });
      const json = await res.json();

      if (sessionSnapshot !== state.sessionId) return;

      if (json.success) {
        track.saved = true;
        track._saving = false;
        track.savedFilename = json.filename;
        track.sizeMB = json.sizeMB;
        updateSingleTrackRow(track.uid, 'session');
        showToast(`Saved ${json.filename} (${json.sizeMB || '?'} MB)`, 'success', 3000);
        fetchLibrary(false);
      } else {
        track._saving = false;
        showToast(`Failed to save "${track.title}": ${json.error || 'error'}`, 'error');
      }
    } catch (err) {
      track._saving = false;
      console.error(`[Auto-Save] Failed for ${track.title}:`, err);
    }
  }

  // ========== WAV CONVERSION ==========
  async function requestWavConversion(trackUid, taskId, sessionSnapshot, retryCount = 0) {
    if (sessionSnapshot !== state.sessionId) return;
    const found = findTrackByUid(trackUid, 'session');
    if (!found) return;
    const track = found.track;
    const maxRetries = 3;

    try {
      const res = await fetch('/api/wav/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, audioId: track.id }),
      });
      const json = await res.json();

      if (sessionSnapshot !== state.sessionId) return;

      if (json.success && json.wavTaskId) {
        pollWavStatus(trackUid, json.wavTaskId, sessionSnapshot);
      } else if (retryCount < maxRetries) {
        const retryDelay = 15000 * (retryCount + 1);
        scheduleTimer(() => {
          requestWavConversion(trackUid, taskId, sessionSnapshot, retryCount + 1);
        }, retryDelay);
      } else {
        markAsMp3Fallback(trackUid, sessionSnapshot);
      }
    } catch {
      if (sessionSnapshot !== state.sessionId) return;
      if (retryCount < maxRetries) {
        scheduleTimer(() => {
          requestWavConversion(trackUid, taskId, sessionSnapshot, retryCount + 1);
        }, 15000);
      } else {
        markAsMp3Fallback(trackUid, sessionSnapshot);
      }
    }
  }

  async function pollWavStatus(trackUid, wavTaskId, sessionSnapshot) {
    for (let i = 0; i < WAV_POLL_MAX_ATTEMPTS; i++) {
      await delay(WAV_POLL_INTERVAL_MS);
      if (sessionSnapshot !== state.sessionId) return;

      const found = findTrackByUid(trackUid, 'session');
      if (!found) return; // Track was deleted from session

      try {
        const res = await fetch(`/api/wav/status/${encodeURIComponent(wavTaskId)}`);
        const json = await res.json();
        if (sessionSnapshot !== state.sessionId) return;

        const flag = json.data?.successFlag || json.data?.status;

        if (json.success && json.data) {
          if (flag === 'SUCCESS') {
            const resp = json.data.response || {};
            const wavUrl = resp.audioWavUrl || resp.wavAudioUrl || resp.audioUrl || resp.url;
            if (wavUrl) {
              const track = found.track;
              track.audioUrl = wavUrl;
              track.wavReady = true;
              track.wavStatus = 'ready';
              track.saved = false;
              track._saving = true;
              updateSingleTrackRow(track.uid, 'session');
              if (state.currentUid === track.uid) {
                DOM.formatBadge.textContent = 'WAV';
              }
              autoSaveTrack(track.uid, sessionSnapshot);
            } else {
              markAsMp3Fallback(trackUid, sessionSnapshot);
            }
            return;
          } else if (flag === 'CREATE_TASK_FAILED' || flag === 'GENERATE_WAV_FAILED') {
            markAsMp3Fallback(trackUid, sessionSnapshot);
            return;
          }
        }
      } catch {
        // Continue polling
      }
    }

    markAsMp3Fallback(trackUid, sessionSnapshot);
  }

  function markAsMp3Fallback(trackUid, sessionSnapshot) {
    if (sessionSnapshot !== state.sessionId) return;
    const found = findTrackByUid(trackUid, 'session');
    if (!found) return;
    const track = found.track;
    track.format = 'mp3';
    track.wavReady = false;
    track.wavStatus = 'fallback';
    updateSingleTrackRow(track.uid, 'session');
    if (state.currentUid === track.uid) {
      DOM.formatBadge.textContent = 'MP3';
    }
    showToast(`WAV failed for "${track.title}" — saved as MP3`, 'warn', 4500);
    if (!track.saved && !track._saving) {
      track._saving = true;
      autoSaveTrack(track.uid, sessionSnapshot);
    }
  }

  // ========== RESET ==========
  function resetAll() {
    // Cancel all active generation, polling, and WAV timers
    state.sessionId++;
    state.generationRunId++;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    clearAllPendingTimers();

    // Stop audio only if playing a session track (or stop unconditionally for clean reset)
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    state.isPlaying = false;
    state.currentUid = null;
    updatePlayPauseIcon();

    // Clear session state
    state.tracks = [];
    state.completed = 0;
    state.total = 0;
    state.activeTasks = [];
    setGeneratingUI(false);

    // Clear form fields
    DOM.promptInput.value = '';
    DOM.titleInput.value = '';
    DOM.styleInput.value = '';
    syncStyleChipsUI();

    // Reset player UI
    DOM.playerTitle.textContent = 'No track selected';
    DOM.playerSubtitle.textContent = 'Get Music From Suno';
    DOM.playerCurrentTime.textContent = '0:00';
    DOM.playerDuration.textContent = '0:00';
    DOM.formatBadge.textContent = DOM.formatSelect.value.toUpperCase();
    setSeekPosition(0);
    DOM.playerArt.innerHTML = DEFAULT_ART_SVG;

    updateTabCounts();
    renderCurrentList();
    updateProgressUI();
    setStatus('Ready');
    showToast('Session reset', 'info', 1800);
  }

  // ========== PLAYLIST RENDERING & DELEGATED EVENTS ==========
  function updateTabCounts() {
    DOM.sessionCount.textContent = String(state.tracks.length);
    DOM.libraryCount.textContent = String(state.libraryTracks.length);
    const activeList = state.activeTab === 'library' ? getFilteredLibraryTracks() : state.tracks;
    DOM.trackCount.textContent = `${activeList.length} track${activeList.length !== 1 ? 's' : ''}`;
  }

  function renderCurrentList() {
    const isLibrary = state.activeTab === 'library';
    const items = isLibrary ? getFilteredLibraryTracks() : state.tracks;

    DOM.playlistList.innerHTML = '';
    updateTabCounts();

    if (items.length === 0) {
      DOM.playlistEmpty.classList.remove('hidden');
      if (isLibrary) {
        DOM.playlistEmptyTitle.textContent = state.libraryFilter ? 'No matching tracks' : 'Library is empty';
        DOM.playlistEmptySub.textContent = state.libraryFilter
          ? 'Try another search query'
          : 'Generated tracks auto-save to done/ and appear here';
      } else {
        DOM.playlistEmptyTitle.textContent = 'No tracks yet';
        DOM.playlistEmptySub.textContent = 'Generate your first song!';
      }
      return;
    }

    DOM.playlistEmpty.classList.add('hidden');
    const frag = document.createDocumentFragment();
    items.forEach((track, idx) => {
      const li = createTrackListItem(track, idx, state.activeTab);
      frag.appendChild(li);
    });
    DOM.playlistList.appendChild(frag);
  }

  function createTrackListItem(track, index, source) {
    const li = document.createElement('li');
    const isActive = state.currentUid === track.uid;
    li.className = 'playlist-item animate-in' + (isActive ? ' active' : '');
    li.dataset.uid = track.uid;
    li.dataset.source = source;
    li.innerHTML = buildTrackHTML(track, index, source, isActive);
    return li;
  }

  function appendTrackRow(track, index, source) {
    DOM.playlistEmpty.classList.add('hidden');
    const li = createTrackListItem(track, index, source);
    DOM.playlistList.appendChild(li);
    updateTabCounts();
  }

  function updateSingleTrackRow(uid, source) {
    if (state.activeTab !== source) return;
    const li = DOM.playlistList.querySelector(`[data-uid="${CSS.escape(uid)}"]`);
    if (!li) return;
    const list = source === 'library' ? getFilteredLibraryTracks() : state.tracks;
    const index = list.findIndex(t => t.uid === uid);
    if (index === -1) return;
    const track = list[index];
    const isActive = state.currentUid === track.uid;
    li.classList.toggle('active', isActive);
    li.innerHTML = buildTrackHTML(track, index, source, isActive);
  }

  function syncActiveRowUI() {
    const items = DOM.playlistList.querySelectorAll('.playlist-item');
    items.forEach((li, idx) => {
      const uid = li.dataset.uid;
      const source = li.dataset.source;
      const isActive = uid === state.currentUid;
      const wasActive = li.classList.contains('active');
      if (isActive || wasActive) {
        const found = findTrackByUid(uid, source);
        if (found) {
          li.classList.toggle('active', isActive);
          li.innerHTML = buildTrackHTML(found.track, idx, source, isActive);
        }
      }
    });
  }

  function buildTrackHTML(track, index, source, isActive) {
    const isCurrentlyPlaying = isActive && state.isPlaying;
    const isPlayable = track.status === 'success' && Boolean(track.audioUrl || track.savedFilename);

    const indexHTML = isCurrentlyPlaying
      ? `<span class="eq-bars"><span></span><span></span><span></span></span>`
      : `${index + 1}`;

    const safeImg = sanitizeImageUrl(track.imageUrl);
    const artHTML = safeImg
      ? `<img src="${escapeHTML(safeImg)}" alt="${escapeHTML(track.title)}" loading="lazy">`
      : SMALL_ART_SVG;

    const playOverlayHTML = isPlayable
      ? `<span class="playlist-play-overlay" data-action="play" title="${isCurrentlyPlaying ? 'Pause' : 'Play'}">
           ${isCurrentlyPlaying
             ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
             : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>'}
         </span>`
      : '';

    const metaText = track.style || track.prompt || (track.sizeMB ? `${track.sizeMB} MB` : '');
    const durationHTML = track.duration
      ? `<span class="playlist-item-duration">${formatTime(track.duration)}</span>`
      : '';

    // Format badge
    let formatBadgeHTML = '';
    if (track.status === 'success') {
      if (track.wavStatus === 'converting') {
        formatBadgeHTML = `<span class="playlist-item-wav converting" title="Converting to lossless WAV...">WAV…</span>`;
      } else if (track.wavReady || track.format === 'wav') {
        formatBadgeHTML = `<span class="playlist-item-wav" title="WAV format">WAV</span>`;
      } else {
        formatBadgeHTML = `<span class="playlist-item-wav playlist-item-mp3" title="MP3 format">MP3</span>`;
      }
    }

    const savedBadge = (source === 'session' && track.saved)
      ? `<span class="playlist-item-saved" title="Saved to done/${escapeHTML(track.savedFilename || '')}">💾</span>`
      : '';

    let statusHTML = '';
    if (source === 'session' && track.status !== 'success') {
      const statusClass = {
        pending: 'status-pending',
        generating: 'status-generating',
        failed: 'status-failed',
      }[track.status] || 'status-pending';

      const statusLabel = {
        pending: 'Pending',
        generating: 'Generating',
        failed: 'Failed',
      }[track.status] || 'Unknown';

      const titleAttr = track.errorMsg ? ` title="${escapeHTML(track.errorMsg)}"` : '';
      statusHTML = `<span class="playlist-item-status ${statusClass}"${titleAttr}>${statusLabel}</span>`;
    }

    const actionsHTML = `
      <div class="playlist-item-actions">
        <button type="button" class="track-action-btn" data-action="details" title="Details & Lyrics">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="16" y1="13" x2="8" y2="13"/>
            <line x1="16" y1="17" x2="8" y2="17"/>
          </svg>
        </button>
        ${(track.prompt || track.style) ? `
          <button type="button" class="track-action-btn" data-action="reuse" title="Reuse prompt in generator">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="17 1 21 5 17 9"/>
              <path d="M3 11V9a4 4 0 0 1 4-4h14"/>
            </svg>
          </button>` : ''}
        ${isPlayable ? `
          <button type="button" class="track-action-btn" data-action="download" title="Download file">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
          </button>` : ''}
        <button type="button" class="track-action-btn danger" data-action="delete" title="${source === 'library' ? 'Delete file from disk' : 'Remove from session'}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
            <path d="M10 11v6M14 11v6"/>
          </svg>
        </button>
      </div>`;

    return `
      <span class="playlist-item-index">${indexHTML}</span>
      <div class="playlist-item-art">${artHTML}${playOverlayHTML}</div>
      <div class="playlist-item-info">
        <div class="playlist-item-title">${escapeHTML(track.title)}</div>
        <div class="playlist-item-meta">${escapeHTML(truncate(metaText, 48))}</div>
      </div>
      ${durationHTML}
      ${formatBadgeHTML}
      ${savedBadge}
      ${statusHTML}
      ${actionsHTML}
    `;
  }

  function onPlaylistClick(e) {
    const li = e.target.closest('.playlist-item');
    if (!li) return;
    const uid = li.dataset.uid;
    const source = li.dataset.source;
    const found = findTrackByUid(uid, source);
    if (!found) return;

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    e.stopPropagation();
    const action = actionEl.dataset.action;

    if (action === 'play') {
      if (state.currentUid === uid) {
        togglePlay();
      } else {
        playTrackByUid(uid, source);
      }
    } else if (action === 'details') {
      openTrackModal(found.track, source);
    } else if (action === 'reuse') {
      reuseTrackSettings(found.track);
    } else if (action === 'download') {
      downloadTrack(found.track);
    } else if (action === 'delete') {
      deleteTrack(found.track, source);
    }
  }

  function onPlaylistDblClick(e) {
    if (e.target.closest('.track-action-btn')) return;
    const li = e.target.closest('.playlist-item');
    if (!li) return;
    playTrackByUid(li.dataset.uid, li.dataset.source);
  }

  // ========== TRACK ACTIONS ==========
  function reuseTrackSettings(track) {
    if (track.style) {
      setCustomMode(true);
      DOM.styleInput.value = track.style;
      DOM.titleInput.value = track.title || '';
      DOM.promptInput.value = track.lyrics || track.prompt || '';
    } else {
      setCustomMode(false);
      DOM.promptInput.value = track.prompt || '';
    }
    if (typeof track.instrumental === 'boolean' && DOM.instrumentalCheck) {
      DOM.instrumentalCheck.checked = track.instrumental;
      if (DOM.vocalMaleCheck && DOM.vocalFemaleCheck) {
        if (track.instrumental) {
          DOM.vocalMaleCheck.checked = false;
          DOM.vocalFemaleCheck.checked = false;
        } else if (track.vocalGender === 'm') {
          DOM.vocalMaleCheck.checked = true;
          DOM.vocalFemaleCheck.checked = false;
          state.lastVocalSelection = { male: true, female: false };
        } else if (track.vocalGender === 'f') {
          DOM.vocalMaleCheck.checked = false;
          DOM.vocalFemaleCheck.checked = true;
          state.lastVocalSelection = { male: false, female: true };
        } else {
          DOM.vocalMaleCheck.checked = state.lastVocalSelection.male;
          DOM.vocalFemaleCheck.checked = state.lastVocalSelection.female;
        }
      }
      updateInstrumentalUI();
      updateModeUI();
      savePreferences();
    }
    if (track.model) selectModelByValue(track.model, true);
    syncStyleChipsUI();
    DOM.promptInput.focus();
    showToast('Loaded settings into generator', 'info', 2000);
  }

  function downloadTrack(track) {
    let href = null;
    if (track.savedFilename) {
      href = `/api/local-audio/${encodeURIComponent(track.savedFilename)}?download=1`;
    } else if (track.audioUrl) {
      href = `/api/proxy-audio?url=${encodeURIComponent(track.audioUrl)}&download=1&filename=${encodeURIComponent(track.title || 'track')}`;
    }
    if (!href) return;
    const a = document.createElement('a');
    a.href = href;
    a.download = track.savedFilename || `${track.title || 'track'}.${track.format || 'mp3'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function deleteTrack(track, source) {
    if (source === 'library') {
      const ok = window.confirm(`Delete "${track.filename}" permanently from done/?`);
      if (!ok) return;
      try {
        const res = await fetch(`/api/saved-tracks/${encodeURIComponent(track.filename)}`, {
          method: 'DELETE',
        });
        const json = await res.json();
        if (!json.success) {
          showToast(`Delete failed: ${json.error || 'Unknown error'}`, 'error');
          return;
        }
        state.libraryTracks = state.libraryTracks.filter(t => t.uid !== track.uid);
        if (state.currentUid === track.uid) stopCurrentPlayback();
        renderCurrentList();
        showToast(`Deleted ${track.filename}`, 'info');
      } catch {
        showToast('Network error deleting file', 'error');
      }
    } else {
      state.tracks = state.tracks.filter(t => t.uid !== track.uid);
      if (state.currentUid === track.uid) stopCurrentPlayback();
      renderCurrentList();
    }
  }

  function stopCurrentPlayback() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    state.currentUid = null;
    state.isPlaying = false;
    updatePlayPauseIcon();
    DOM.playerTitle.textContent = 'No track selected';
    DOM.playerSubtitle.textContent = 'Get Music From Suno';
    DOM.playerCurrentTime.textContent = '0:00';
    DOM.playerDuration.textContent = '0:00';
    DOM.playerArt.innerHTML = DEFAULT_ART_SVG;
    setSeekPosition(0);
  }

  // ========== MODAL (Track Details & Lyrics) ==========
  function openTrackModal(track, source) {
    state.modalTrackUid = track.uid;
    state.modalTrackSource = source;

    DOM.modalTitle.textContent = track.title || 'Untitled';
    const safeImg = sanitizeImageUrl(track.imageUrl);
    DOM.modalArt.innerHTML = safeImg
      ? `<img src="${escapeHTML(safeImg)}" alt="${escapeHTML(track.title)}">`
      : SMALL_ART_SVG;

    const badges = [];
    if (track.format) badges.push(track.format.toUpperCase());
    if (track.model) badges.push(track.model);
    if (track.duration) badges.push(formatTime(track.duration));
    if (track.sizeMB) badges.push(`${track.sizeMB} MB`);
    if (track.instrumental === true) badges.push('Instrumental');
    if (track.instrumental === false) {
      if (track.vocalGender === 'm') badges.push('Male Vocals');
      else if (track.vocalGender === 'f') badges.push('Female Vocals');
      else badges.push('Vocals');
    }
    DOM.modalBadges.innerHTML = badges
      .map(b => `<span class="modal-badge">${escapeHTML(b)}</span>`)
      .join('');

    const sections = [];
    if (track.style) {
      sections.push(`
        <div>
          <div class="modal-section-label">Style / Tags</div>
          <div class="modal-text-box">${escapeHTML(track.style)}</div>
        </div>`);
    }
    if (track.lyrics) {
      sections.push(`
        <div>
          <div class="modal-section-label">Lyrics / Generation Text</div>
          <div class="modal-text-box">${escapeHTML(track.lyrics)}</div>
        </div>`);
    } else if (track.prompt) {
      sections.push(`
        <div>
          <div class="modal-section-label">Prompt</div>
          <div class="modal-text-box">${escapeHTML(track.prompt)}</div>
        </div>`);
    }
    if (track.savedFilename) {
      sections.push(`
        <div>
          <div class="modal-section-label">Local File</div>
          <div class="modal-text-box">done/${escapeHTML(track.savedFilename)}</div>
        </div>`);
    }
    if (sections.length === 0) {
      sections.push(`<div class="modal-text-box">No extra metadata available for this file.</div>`);
    }

    DOM.modalBody.innerHTML = sections.join('');
    DOM.modalCopyBtn.classList.toggle('hidden', !(track.lyrics || track.prompt || track.style));
    DOM.modalReuseBtn.classList.toggle('hidden', !(track.prompt || track.style));
    DOM.modalDownloadBtn.classList.toggle('hidden', !(track.savedFilename || track.audioUrl));

    DOM.trackModal.classList.remove('hidden');
  }

  function closeTrackModal() {
    DOM.trackModal.classList.add('hidden');
    state.modalTrackUid = null;
    state.modalTrackSource = null;
  }

  async function copyModalText() {
    const found = findTrackByUid(state.modalTrackUid, state.modalTrackSource);
    if (!found) return;
    const text = found.track.lyrics || found.track.prompt || found.track.style || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied to clipboard', 'success', 2000);
    } catch {
      showToast('Could not access clipboard', 'warn');
    }
  }

  // ========== AUDIO PLAYBACK ==========
  function getAudioSrcForTrack(track) {
    // Prefer local disk file when already saved (fast seeking & zero bandwidth)
    if (track.savedFilename) {
      return `/api/local-audio/${encodeURIComponent(track.savedFilename)}`;
    }
    if (track.isLocal && track.audioUrl) {
      return track.audioUrl;
    }
    if (track.audioUrl) {
      return `/api/proxy-audio?url=${encodeURIComponent(track.audioUrl)}`;
    }
    return null;
  }

  function playTrackByUid(uid, source) {
    const found = findTrackByUid(uid, source);
    if (!found) return;
    const track = found.track;
    const src = getAudioSrcForTrack(track);
    if (!src) return;

    state.currentUid = track.uid;
    state.playingSource = found.source;

    audio.src = src;
    audio.load();
    audio.play().catch(() => {});

    // Update player metadata
    DOM.playerTitle.textContent = track.title || 'Untitled';
    DOM.playerSubtitle.textContent = truncate(track.style || track.prompt || 'Get Music From Suno', 55);
    DOM.playerCurrentTime.textContent = '0:00';
    DOM.playerDuration.textContent = track.duration ? formatTime(track.duration) : '0:00';
    setSeekPosition(0);

    const safeImg = sanitizeImageUrl(track.imageUrl);
    DOM.playerArt.innerHTML = safeImg
      ? `<img src="${escapeHTML(safeImg)}" alt="${escapeHTML(track.title)}">`
      : DEFAULT_ART_SVG;

    const actualFormat = (track.wavReady || track.format === 'wav') ? 'WAV' : 'MP3';
    DOM.formatBadge.textContent = actualFormat;

    syncActiveRowUI();
    const activeEl = DOM.playlistList.querySelector(`[data-uid="${CSS.escape(track.uid)}"]`);
    if (activeEl) activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function togglePlay() {
    if (!state.currentUid) {
      const list = state.activeTab === 'library' ? getFilteredLibraryTracks() : state.tracks;
      const firstReady = list.find(t => t.status === 'success' && (t.audioUrl || t.savedFilename));
      if (firstReady) {
        playTrackByUid(firstReady.uid, state.activeTab);
      }
      return;
    }

    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }

  function getPlayableList(source) {
    const list = source === 'library' ? getFilteredLibraryTracks() : state.tracks;
    return list.filter(t => t.status === 'success' && (t.audioUrl || t.savedFilename));
  }

  function prevTrack() {
    const playable = getPlayableList(state.playingSource);
    if (playable.length === 0) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const curIdx = playable.findIndex(t => t.uid === state.currentUid);
    const prevIdx = curIdx <= 0 ? playable.length - 1 : curIdx - 1;
    playTrackByUid(playable[prevIdx].uid, state.playingSource);
  }

  function nextTrack(manual = false) {
    const playable = getPlayableList(state.playingSource);
    if (playable.length === 0) return;
    const curIdx = playable.findIndex(t => t.uid === state.currentUid);
    const isLast = curIdx === playable.length - 1;

    if (!manual && isLast && state.repeatMode === 'off') {
      state.isPlaying = false;
      updatePlayPauseIcon();
      return;
    }

    const nextIdx = (curIdx === -1 || isLast) ? 0 : curIdx + 1;
    if (playable[nextIdx].uid === state.currentUid && playable.length === 1) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    playTrackByUid(playable[nextIdx].uid, state.playingSource);
  }

  function onAudioEnded() {
    if (state.repeatMode === 'one') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    nextTrack(false);
  }

  function updatePlayPauseIcon() {
    DOM.iconPlay.classList.toggle('hidden', state.isPlaying);
    DOM.iconPause.classList.toggle('hidden', !state.isPlaying);
  }

  function updateSeek() {
    if (!isFinite(audio.duration) || audio.duration <= 0 || isSeeking) return;
    const pct = (audio.currentTime / audio.duration) * 100;
    setSeekPosition(pct);
  }

  // ========== PROGRESS ==========
  function updateProgressUI() {
    DOM.progressCounter.textContent = `${state.completed} / ${state.total}`;
    const pct = state.total > 0 ? Math.min(100, (state.completed / state.total) * 100) : 0;
    DOM.progressBarFill.style.width = `${pct}%`;
  }

  function setStatus(msg) {
    DOM.progressStatus.textContent = msg;
  }

  // ========== TOASTS ==========
  function showToast(message, type = 'info', durationMs = 3500) {
    if (!DOM.toastContainer) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    DOM.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 220);
    }, durationMs);
  }

  // ========== UTILS ==========
  function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function formatTime(secs) {
    if (!secs || !isFinite(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function truncate(str, len) {
    if (!str) return '';
    return str.length > len ? str.slice(0, len) + '...' : str;
  }

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeImageUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return null;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      return null;
    }
    return null;
  }

  // ========== THEME ==========
  function initTheme() {
    const saved = localStorage.getItem('theme') || 'dark';
    applyTheme(saved);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    localStorage.setItem('theme', next);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (theme === 'light') {
      DOM.iconSun.classList.add('hidden');
      DOM.iconMoon.classList.remove('hidden');
    } else {
      DOM.iconSun.classList.remove('hidden');
      DOM.iconMoon.classList.add('hidden');
    }
  }

  // ========== START ==========
  document.addEventListener('DOMContentLoaded', init);
})();
