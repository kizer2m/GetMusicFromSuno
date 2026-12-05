/**
 * Get Music From Suno — AI Music Generator
 * Backend server (Express.js)
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

// Polyfill fetch for Node.js < 18
if (typeof globalThis.fetch === 'undefined') {
  try {
    globalThis.fetch = require('node-fetch');
  } catch (e) {
    console.error('❌ fetch is not available. Install node-fetch: npm install node-fetch@2');
    process.exit(1);
  }
}

const app = express();
const pkg = require('./package.json');
const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const API_KEY = process.env.SUNO_API_KEY;
const API_BASE = process.env.SUNO_API_BASE || 'https://api.sunoapi.org/api/v1';
const DONE_DIR = path.join(__dirname, 'done');
const LIBRARY_FILE = path.join(DONE_DIR, 'library.json');
const API_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 120000;

// Ensure done/ exists
if (!fs.existsSync(DONE_DIR)) {
  fs.mkdirSync(DONE_DIR, { recursive: true });
}

// Restrict CORS to local origins (or explicit CORS_ORIGIN env var)
const allowedOrigins = new Set(
  (process.env.CORS_ORIGIN || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (
      allowedOrigins.has(origin) ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      return callback(null, true);
    }
    return callback(new Error('CORS origin not allowed'));
  },
}));
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ========== Console Styling ==========
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  red: '\x1b[31m',
  white: '\x1b[37m',
  bgGreen: '\x1b[42m',
  bgRed: '\x1b[41m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m',
  bgMagenta: '\x1b[45m',
  bgCyan: '\x1b[46m',
};

function log(icon, label, msg, color = C.white) {
  const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false });
  console.log(`${C.dim}${timestamp}${C.reset} ${icon}  ${C.bold}${color}${label}${C.reset} ${msg}`);
}

function logSuccess(label, msg) { log('✅', label, msg, C.green); }
function logInfo(label, msg) { log('ℹ️', label, msg, C.cyan); }
function logWarn(label, msg) { log('⚠️', label, msg, C.yellow); }
function logError(label, msg) { log('❌', label, msg, C.red); }
function logStep(label, msg) { log('🔄', label, msg, C.blue); }
function logSave(label, msg) { log('💾', label, msg, C.magenta); }
function logMusic(label, msg) { log('🎵', label, msg, C.cyan); }

function drawBox(lines) {
  const maxLen = Math.max(...lines.map(l => l.replace(/\x1b\[[0-9;]*m/g, '').length));
  const border = '═'.repeat(maxLen + 2);
  console.log(`\n${C.cyan}╔${border}╗${C.reset}`);
  lines.forEach(line => {
    const cleanLen = line.replace(/\x1b\[[0-9;]*m/g, '').length;
    const padding = ' '.repeat(maxLen - cleanLen);
    console.log(`${C.cyan}║${C.reset} ${line}${padding} ${C.cyan}║${C.reset}`);
  });
  console.log(`${C.cyan}╚${border}╝${C.reset}\n`);
}

// ========== Security & File Utilities ==========
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function sanitizeFilename(name) {
  let clean = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  if (!clean || WINDOWS_RESERVED_RE.test(clean)) {
    clean = 'track';
  }
  return clean;
}

function isPrivateOrLocalHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }
  // IPv4 private / loopback / link-local ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 loopback / unique local / link-local
  if (/^(::1|fc|fd|fe8|fe9|fea|feb)/i.test(h)) {
    return true;
  }
  return false;
}

function validateExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'Missing URL' };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTPS audio URLs are allowed' };
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    return { valid: false, error: 'Blocked private or local host URL' };
  }
  return { valid: true, url: parsed.toString() };
}

function toNodeReadable(body) {
  if (!body) return null;
  if (typeof body.pipe === 'function') return body;
  if (typeof Readable.fromWeb === 'function') return Readable.fromWeb(body);
  return null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ========== Library Metadata Storage ==========
let libraryWriteChain = Promise.resolve();

async function readLibrary() {
  try {
    const raw = await fsp.readFile(LIBRARY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function updateLibrary(mutator) {
  libraryWriteChain = libraryWriteChain.then(async () => {
    const entries = await readLibrary();
    const updated = await mutator(entries);
    const tmpFile = `${LIBRARY_FILE}.tmp`;
    await fsp.writeFile(tmpFile, JSON.stringify(updated, null, 2), 'utf8');
    await fsp.rename(tmpFile, LIBRARY_FILE);
    return updated;
  }).catch(err => {
    logWarn('Library', `Failed to update library.json: ${err.message}`);
  });
  return libraryWriteChain;
}

async function getUniqueFilename(baseName, ver, ext) {
  let candidate = `${baseName}_${ver}${ext}`;
  let counter = 2;
  while (true) {
    try {
      await fsp.access(path.join(DONE_DIR, candidate));
      candidate = `${baseName}_${ver} (${counter})${ext}`;
      counter++;
    } catch {
      return candidate;
    }
  }
}

function resolveDoneFile(filename) {
  if (typeof filename !== 'string' || !filename) return null;
  const safe = path.basename(filename);
  if (safe !== filename) return null;
  const ext = path.extname(safe).toLowerCase();
  if (ext !== '.wav' && ext !== '.mp3') return null;
  const fullPath = path.resolve(DONE_DIR, safe);
  if (!fullPath.startsWith(path.resolve(DONE_DIR) + path.sep)) return null;
  return { filename: safe, filepath: fullPath, ext };
}

// ========== API Utility ==========
async function apiFetch(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const headers = {
    'Authorization': `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
    ...options.headers,
  };

  logStep('API', `${options.method || 'GET'} ${url.replace(API_BASE, '')}`);

  const res = await fetchWithTimeout(url, { ...options, headers }, API_TIMEOUT_MS);
  const rawText = await res.text();

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    const preview = rawText.replace(/\s+/g, ' ').slice(0, 120);
    throw new Error(`Invalid JSON from API (HTTP ${res.status}): ${preview || 'empty response'}`);
  }

  if (body.code !== 200) {
    logWarn('API', `Response code ${body.code}: ${body.msg || 'unknown'}`);
  }

  return body;
}

// ========== Vocal Direction & Style Matching ==========
const VOCAL_STYLE_PROFILES = [
  {
    label: 'Jazz',
    match: /\b(jazz|swing|bossa|lounge|bebop|crooner)\b|джаз|свинг|босса|лаунж/i,
    m: 'smooth warm jazzy male crooner vocals, rich velvety timbre',
    f: 'smooth warm jazzy female vocals, velvety smoky timbre',
  },
  {
    label: 'Metal',
    match: /\b(metal|hardcore|djent|thrash|deathcore|metalcore)\b|метал|хардкор/i,
    m: 'intense heavy metal male vocals, commanding gritty timbre',
    f: 'intense fierce metal female vocals, soaring powerful timbre',
  },
  {
    label: 'Rock',
    match: /\b(rock|grunge|punk|alt-rock|alternative|garage|post-punk|britpop)\b|рок|гранж|панк/i,
    m: 'powerful gritty rock male vocals, expressive raspy timbre',
    f: 'powerful edgy rock female vocals, expressive raspy timbre',
  },
  {
    label: 'Hip-Hop',
    match: /\b(hip-hop|hip hop|rap|trap|drill|boom bap)\b|хип-хоп|рэп|трэп/i,
    m: 'confident rhythmic male hip-hop vocals, crisp vocal delivery',
    f: 'confident rhythmic female hip-hop vocals, crisp vocal delivery',
  },
  {
    label: 'R&B / Soul',
    match: /\b(r&b|rnb|soul|funk|motown|neo-soul|groove)\b|соул|фанк|рнб/i,
    m: 'soulful R&B male vocals, silky smooth expressive timbre',
    f: 'soulful R&B female vocals, rich warm expressive timbre',
  },
  {
    label: 'Blues',
    match: /\b(blues)\b|блюз/i,
    m: 'soulful gritty blues male vocals, deep weathered timbre',
    f: 'soulful gritty blues female vocals, rich smoky timbre',
  },
  {
    label: 'Pop',
    match: /\b(pop|disco|synthpop|electropop|dance)\b|поп|диско/i,
    m: 'crisp modern pop male vocals, clear melodic tone',
    f: 'crisp modern pop female vocals, bright melodic tone',
  },
  {
    label: 'Country',
    match: /\b(country|americana|bluegrass|western)\b|кантри/i,
    m: 'warm country male vocals, natural storytelling timbre',
    f: 'warm country female vocals, bright heartfelt timbre',
  },
  {
    label: 'Folk / Acoustic',
    match: /\b(folk|acoustic|indie|singer-songwriter|ballad)\b|фолк|акустик|инди|баллад/i,
    m: 'intimate acoustic male vocals, warm natural timbre',
    f: 'intimate acoustic female vocals, soft airy natural timbre',
  },
  {
    label: 'Electronic',
    match: /\b(edm|house|techno|trance|dubstep|dnb|drum and bass|electronic|synthwave|cyberpunk|retrowave|vaporwave|electro)\b|электро|синтвейв|хаус|техно|транс/i,
    m: 'clean atmospheric electronic male vocals, polished modern tone',
    f: 'ethereal soaring electronic female vocals, crisp polished tone',
  },
  {
    label: 'Cinematic / Classical',
    match: /\b(classical|cinematic|orchestral|opera|epic|symphonic|soundtrack)\b|классик|оркестр|эпич|опер/i,
    m: 'rich resonant cinematic male vocals, expressive dramatic timbre',
    f: 'soaring crystalline cinematic female vocals, expressive lyrical timbre',
  },
  {
    label: 'Reggae',
    match: /\b(reggae|ska|dub|dancehall)\b|регги/i,
    m: 'laid-back warm reggae male vocals, rhythmic melodic tone',
    f: 'laid-back warm reggae female vocals, smooth rhythmic tone',
  },
  {
    label: 'Latin',
    match: /\b(latin|salsa|reggaeton|bachata|flamenco|samba)\b|латин|сальса|фламенко/i,
    m: 'passionate rhythmic latin male vocals, warm expressive tone',
    f: 'passionate rhythmic latin female vocals, bright expressive tone',
  },
  {
    label: 'Gospel',
    match: /\b(gospel|choir|worship)\b|госпел|хор/i,
    m: 'powerful soulful gospel male vocals, rich uplifting timbre',
    f: 'powerful soulful gospel female vocals, soaring uplifting timbre',
  },
  {
    label: 'Lo-Fi / Chill',
    match: /\b(lo-fi|lofi|chill|ambient|downtempo|dream|cozy|fireplace|sleep|relax)\b|лоу-фай|лоуфай|чилл|эмбиент|уют/i,
    m: 'soft mellow male vocals, gentle warm relaxed timbre',
    f: 'soft dreamy female vocals, gentle airy warm timbre',
  },
];

const NON_ENGLISH_LANG_RE = /\b(russian|spanish|french|german|italian|japanese|korean|chinese|mandarin|portuguese|ukrainian|arabic|hindi|turkish|polish|swedish|dutch)\b|русск|украинск|испанск|французск|немецк|итальянск|японск|корейск|китайск/i;
const ENGLISH_MENTION_RE = /\benglish\b|английск/i;

function resolveVocalGender(raw) {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'm' || val === 'male') return 'm';
  if (val === 'f' || val === 'female') return 'f';
  if (val === 'random' || val === 'both') return Math.random() < 0.5 ? 'm' : 'f';
  return null;
}

function buildVocalDirection(styleSourceText, gender) {
  const text = String(styleSourceText || '');
  const matched = VOCAL_STYLE_PROFILES.find(p => p.match.test(text));
  const voiceDesc = matched
    ? matched[gender]
    : (gender === 'm'
      ? 'expressive male vocals with tone and timbre matched to the music style'
      : 'expressive female vocals with tone and timbre matched to the music style');

  const parts = [voiceDesc];
  if (!NON_ENGLISH_LANG_RE.test(text) && !ENGLISH_MENTION_RE.test(text)) {
    parts.push('English lyrics');
  }

  return {
    profileLabel: matched ? matched.label : 'Auto-matched',
    direction: parts.join(', '),
  };
}

function appendVocalDirection(baseText, direction, maxLen) {
  const cleanBase = String(baseText || '').replace(/[,\s]+$/g, '').trim();
  if (!direction) return cleanBase;
  if (!cleanBase) return direction.slice(0, maxLen);

  const separator = /[.!?]$/.test(cleanBase) ? ' ' : ', ';
  const combined = `${cleanBase}${separator}${direction}`;
  if (combined.length <= maxLen) return combined;

  const allowedBaseLen = Math.max(0, maxLen - direction.length - separator.length);
  if (allowedBaseLen === 0) return direction.slice(0, maxLen);
  return `${cleanBase.slice(0, allowedBaseLen).replace(/[,\s]+$/g, '')}${separator}${direction}`;
}

// ========== Routes ==========

// Generate music
app.post('/api/generate', async (req, res) => {
  try {
    const { prompt, customMode, instrumental, model, title, style, negativeTags, vocalGender, vocalRandom } = req.body || {};
    const isCustom = Boolean(customMode);
    const isInstrumental = instrumental !== undefined ? Boolean(instrumental) : true;
    const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanStyle = typeof style === 'string' ? style.trim() : '';

    if (isCustom) {
      if (!cleanStyle) {
        return res.status(400).json({ success: false, error: 'Style is required in Custom Mode' });
      }
      if (!isInstrumental && !cleanPrompt) {
        return res.status(400).json({ success: false, error: 'Lyrics / prompt is required for vocal tracks in Custom Mode' });
      }
    } else if (!cleanPrompt) {
      return res.status(400).json({ success: false, error: 'Prompt is required' });
    }

    const resolvedGender = !isInstrumental ? resolveVocalGender(vocalGender) : null;
    let finalPrompt = cleanPrompt;
    let finalStyle = cleanStyle;
    let vocalLogStr = '';

    if (!isInstrumental && resolvedGender) {
      const styleSource = isCustom ? cleanStyle : cleanPrompt;
      const { profileLabel, direction } = buildVocalDirection(styleSource, resolvedGender);
      const genderLabel = resolvedGender === 'm' ? 'Male' : 'Female';
      const randomTag = vocalRandom ? ' (random)' : '';
      vocalLogStr = ` | Vocal: ${resolvedGender === 'm' ? C.blue : C.magenta}${genderLabel}${randomTag}${C.reset} [${profileLabel}]`;

      if (isCustom) {
        finalStyle = appendVocalDirection(cleanStyle, direction, 950);
      } else {
        finalPrompt = appendVocalDirection(cleanPrompt, direction, 490);
      }
    }

    const modeTag = isCustom ? `${C.magenta}Custom${C.reset}` : `${C.cyan}Simple${C.reset}`;
    const summaryText = isCustom
      ? `Title: "${cleanTitle || 'Auto'}" | Style: "${finalStyle.slice(0, 50)}"`
      : `Prompt: "${finalPrompt.slice(0, 60)}${finalPrompt.length > 60 ? '...' : ''}"`;

    logMusic(
      'Generate',
      `Mode: ${modeTag} | Model: ${C.bold}${model || 'V6'}${C.reset} | Instrumental: ${isInstrumental ? C.green + 'Yes' : C.yellow + 'No'}${C.reset}${vocalLogStr} | ${summaryText}`
    );

    const payload = {
      prompt: finalPrompt,
      customMode: isCustom,
      instrumental: isInstrumental,
      model: model || 'V6',
      callBackUrl: 'https://example.com/callback',
    };
    if (cleanTitle) payload.title = cleanTitle;
    if (finalStyle) payload.style = finalStyle;
    if (isCustom && resolvedGender) {
      payload.vocalGender = resolvedGender;
    }
    if (typeof negativeTags === 'string' && negativeTags.trim()) {
      payload.negativeTags = negativeTags.trim();
    }

    const result = await apiFetch('/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (result.code === 200 && result.data?.taskId) {
      logSuccess('Generate', `Task created: ${C.bold}${result.data.taskId}${C.reset}`);
      return res.json({ success: true, taskId: result.data.taskId, vocalGender: resolvedGender });
    }
    logError('Generate', result.msg || 'Generation failed');
    return res.status(400).json({ success: false, error: result.msg || 'Generation failed' });
  } catch (err) {
    logError('Generate', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Check task status
app.get('/api/status/:taskId', async (req, res) => {
  try {
    const taskId = encodeURIComponent(req.params.taskId);
    const result = await apiFetch(`/generate/record-info?taskId=${taskId}`, {
      method: 'GET',
    });

    if (result.code === 200) {
      const d = result.data;
      const statusFlag = d?.status || d?.successFlag;
      const taskType = d?.type || 'UNKNOWN';
      const sunoData = d?.response?.sunoData;

      // Parse generation params
      let parsedParam = {};
      try { if (d?.param) parsedParam = JSON.parse(d.param); } catch {}

      // Log task-level info on status change
      if (statusFlag === 'SUCCESS' || statusFlag === 'FIRST_SUCCESS') {
        logSuccess('Status', `Task ${req.params.taskId.slice(0, 12)}... → ${C.bold}${statusFlag}${C.reset}`);
        const instrStr = parsedParam.instrumental !== undefined ? ` | Instrumental: ${C.bold}${parsedParam.instrumental ? 'Yes' : 'No'}${C.reset}` : '';
        logInfo('Status', `Type: ${C.bold}${taskType}${C.reset} | Model: ${C.bold}${parsedParam.model || 'N/A'}${C.reset}${instrStr}`);

        if (sunoData && sunoData.length > 0) {
          logInfo('Status', `Tracks: ${C.bold}${sunoData.length}${C.reset}`);

          sunoData.forEach((t, i) => {
            const dur = t.duration ? `${Math.floor(t.duration / 60)}:${String(Math.floor(t.duration % 60)).padStart(2, '0')}` : '?';
            logMusic('Track', `#${i + 1} "${t.title || 'untitled'}" | ${dur} | ${C.dim}ID: ${(t.id || '').slice(0, 12)}${C.reset}`);

            // Tags & model
            if (t.tags) logInfo('  Tags', `${t.tags}`);
            if (t.modelName) {
              const modelFriendly = {
                'chirp-hawk': 'V6', 'chirp-v6': 'V6', 'suno-v6': 'V6',
                'chirp-hawk-wild': 'V6 Wild', 'chirp-v6-wild': 'V6 Wild', 'suno-v6-wild': 'V6 Wild',
                'chirp-goose': 'V6 Mini', 'chirp-v6-mini': 'V6 Mini', 'suno-v6-mini': 'V6 Mini',
                'chirp-fenix': 'V5.5 (Legacy)', 'chirp-crow': 'V5 (Legacy)',
                'chirp-bluejay': 'V4.5 Plus (Legacy)', 'chirp-auk-turbo': 'V4.5 All (Legacy)',
                'chirp-auk': 'V4.5 (Legacy)', 'chirp-v4': 'V4 (Legacy)', 'chirp-v3-5': 'V3.5 (Legacy)',
              }[t.modelName] || t.modelName;
              logInfo('  Model', `${modelFriendly} (${t.modelName})`);
            }
            if (t.createTime) {
              const ts = typeof t.createTime === 'number' ? new Date(t.createTime).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' }) : t.createTime;
              logInfo('  Created', `${ts}`);
            }

            // Watermark removal log — compare source vs processed URLs
            const hasSourceAudio = t.sourceAudioUrl || t.source_audio_url;
            const hasProcessedAudio = t.audioUrl || t.audio_url;
            if (hasSourceAudio && hasProcessedAudio && hasSourceAudio !== hasProcessedAudio) {
              logSuccess('  Watermark', `${C.green}Removed${C.reset} — clean audio URL ready`);
            } else if (hasProcessedAudio) {
              logInfo('  Watermark', `Audio is watermark-free`);
            }
          });
        }

        // Error info (if any)
        if (d?.errorCode || d?.errorMessage) {
          logWarn('Status', `Error: [${d.errorCode}] ${d.errorMessage}`);
        }

      } else if (statusFlag === 'TEXT_SUCCESS') {
        logStep('Status', `Task ${req.params.taskId.slice(0, 12)}... → ${C.bold}TEXT_SUCCESS${C.reset} (lyrics ready, audio generating...)`);

      } else if (
        statusFlag === 'CREATE_TASK_FAILED' ||
        statusFlag === 'GENERATE_AUDIO_FAILED' ||
        statusFlag === 'SENSITIVE_WORD_ERROR' ||
        statusFlag === 'CALLBACK_EXCEPTION'
      ) {
        logError('Status', `Task ${req.params.taskId.slice(0, 12)}... → ${C.bold}${statusFlag}${C.reset}`);
        if (d?.errorCode || d?.errorMessage) {
          logError('Status', `Error: [${d.errorCode || 'N/A'}] ${d.errorMessage || 'No details'}`);
        }

      } else if (statusFlag === 'PENDING') {
        logStep('Status', `Task ${req.params.taskId.slice(0, 12)}... → ${C.dim}PENDING${C.reset}`);
      }

      return res.json({ success: true, data: result.data });
    }
    return res.status(400).json({ success: false, error: result.msg || 'Status check failed' });
  } catch (err) {
    logError('Status', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Initiate WAV conversion
app.post('/api/wav/generate', async (req, res) => {
  try {
    const { taskId, audioId } = req.body || {};
    if (!taskId && !audioId) {
      return res.status(400).json({ success: false, error: 'Missing taskId or audioId' });
    }

    const payload = { callBackUrl: 'https://example.com/callback' };
    if (taskId) payload.taskId = taskId;
    if (audioId) payload.audioId = audioId;

    logStep('WAV', `Converting to WAV: taskId=${(taskId || '').slice(0, 12)}, audioId=${(audioId || '').slice(0, 12)}...`);

    const result = await apiFetch('/wav/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (result.code === 200) {
      const wavTaskId = result.data?.taskId || result.data;
      logSuccess('WAV', `Conversion started, wavTaskId: ${C.bold}${wavTaskId}${C.reset}`);
      return res.json({ success: true, wavTaskId });
    }

    logWarn('WAV', `Code ${result.code}: ${result.msg || 'WAV generation failed'}`);
    return res.status(400).json({ success: false, error: result.msg || 'WAV generation failed', code: result.code });
  } catch (err) {
    logError('WAV', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Check WAV conversion status
app.get('/api/wav/status/:taskId', async (req, res) => {
  try {
    const taskId = encodeURIComponent(req.params.taskId);
    const result = await apiFetch(`/wav/record-info?taskId=${taskId}`, {
      method: 'GET',
    });

    if (result.code === 200 && result.data) {
      const flag = result.data.successFlag || result.data.status;
      const wavUrl = result.data.response?.audioWavUrl;

      if (flag === 'SUCCESS' && wavUrl) {
        logSuccess('WAV', `Conversion complete! URL: ${wavUrl.slice(0, 60)}...`);
      } else if (flag === 'PENDING') {
        logStep('WAV', `Still converting... (${req.params.taskId.slice(0, 12)})`);
      } else {
        logWarn('WAV', `Flag: ${flag}`);
      }

      return res.json({ success: true, data: result.data });
    }
    return res.status(400).json({ success: false, error: result.msg || 'WAV status check failed' });
  } catch (err) {
    logError('WAV Status', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Get account balance / credits
app.get('/api/balance', async (req, res) => {
  try {
    const result = await apiFetch('/generate/credit', { method: 'GET' });
    if (result.code === 200) {
      logInfo('Balance', `Credits: ${C.bold}${result.data}${C.reset}`);
      return res.json({ success: true, data: result.data });
    }
    return res.json({ success: true, data: result.data || result, raw: true });
  } catch (err) {
    logError('Balance', err.message);
    return res.json({ success: false, data: { credits: 'N/A' }, error: err.message });
  }
});

// Proxy audio with streaming + HTTP Range support (avoids CORS & RAM spikes)
app.get('/api/proxy-audio', async (req, res) => {
  try {
    const { url, download, filename } = req.query;
    const check = validateExternalUrl(url);
    if (!check.valid) {
      return res.status(400).send(check.error);
    }

    const upstreamHeaders = {};
    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const response = await fetchWithTimeout(check.url, { headers: upstreamHeaders }, DOWNLOAD_TIMEOUT_MS);
    if (!response.ok && response.status !== 206) {
      throw new Error(`Upstream ${response.status}`);
    }

    const upstreamType = response.headers.get('content-type') || '';
    const isWav = check.url.toLowerCase().includes('.wav') || upstreamType.includes('wav');
    res.status(response.status);
    res.setHeader('Content-Type', isWav ? 'audio/wav' : (upstreamType || 'audio/mpeg'));
    res.setHeader('Accept-Ranges', response.headers.get('accept-ranges') || 'bytes');

    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (download === '1') {
      const ext = isWav ? '.wav' : '.mp3';
      const safeDownloadName = sanitizeFilename(filename || 'track') + ext;
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    }

    const nodeStream = toNodeReadable(response.body);
    if (nodeStream) {
      req.on('close', () => {
        if (!res.writableEnded) nodeStream.destroy();
      });
      nodeStream.on('error', (err) => {
        if (!res.headersSent) res.status(502).send('Stream error');
        else res.end();
        logWarn('Proxy', `Stream interrupted: ${err.message}`);
      });
      nodeStream.pipe(res);
    } else {
      const arrayBuffer = await response.arrayBuffer();
      res.send(Buffer.from(arrayBuffer));
    }
  } catch (err) {
    logError('Proxy', err.message);
    if (!res.headersSent) res.status(500).send('Proxy error');
  }
});

// Serve saved local audio from done/ (native Range support & fast seeking)
app.get('/api/local-audio/:filename', async (req, res) => {
  try {
    const resolved = resolveDoneFile(req.params.filename);
    if (!resolved) {
      return res.status(400).send('Invalid filename');
    }

    try {
      await fsp.access(resolved.filepath);
    } catch {
      return res.status(404).send('Track not found');
    }

    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(resolved.filename)}"; filename*=UTF-8''${encodeURIComponent(resolved.filename)}`);
    }

    return res.sendFile(resolved.filepath);
  } catch (err) {
    logError('LocalAudio', err.message);
    if (!res.headersSent) res.status(500).send('Failed to serve audio');
  }
});

// Save track to done/ folder (atomic streamed write + collision protection + metadata)
app.post('/api/save-track', async (req, res) => {
  let partPath = null;
  try {
    const {
      url,
      title,
      id,
      taskId,
      format,
      version,
      prompt,
      style,
      lyrics,
      duration,
      imageUrl,
      model,
      instrumental,
      vocalGender,
    } = req.body || {};

    const check = validateExternalUrl(url);
    if (!check.valid) {
      return res.status(400).json({ success: false, error: check.error });
    }

    const safeName = sanitizeFilename(title || 'track');
    const ver = sanitizeFilename(version || 'V1').replace(/\s+/g, '');
    const ext = (format === 'wav' || check.url.toLowerCase().includes('.wav')) ? '.wav' : '.mp3';
    const actualFormat = ext === '.wav' ? 'wav' : 'mp3';

    // Deduplicate only if exact same audioId + format already saved on disk
    if (id) {
      const existingLib = await readLibrary();
      const dup = existingLib.find(item => item.audioId === id && item.format === actualFormat);
      if (dup && dup.filename) {
        const dupResolved = resolveDoneFile(dup.filename);
        if (dupResolved) {
          try {
            const stat = await fsp.stat(dupResolved.filepath);
            logInfo('Save', `Already saved (same audioId): ${dup.filename}`);
            return res.json({
              success: true,
              filename: dup.filename,
              sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
              alreadyExists: true,
            });
          } catch {
            // File was removed from disk, proceed with re-saving
          }
        }
      }
    }

    const filename = await getUniqueFilename(safeName, ver, ext);
    const filepath = path.join(DONE_DIR, filename);
    partPath = `${filepath}.${Date.now()}.part`;

    logSave('Save', `Downloading ${C.bold}${ext.toUpperCase()}${C.reset}: ${check.url.slice(0, 60)}...`);

    const response = await fetchWithTimeout(check.url, {}, DOWNLOAD_TIMEOUT_MS);
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);

    const nodeStream = toNodeReadable(response.body);
    if (nodeStream) {
      await pipeline(nodeStream, fs.createWriteStream(partPath));
    } else {
      const arrayBuffer = await response.arrayBuffer();
      await fsp.writeFile(partPath, Buffer.from(arrayBuffer));
    }

    await fsp.rename(partPath, filepath);
    partPath = null;

    const stat = await fsp.stat(filepath);
    const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
    logSuccess('Save', `${C.bold}${filename}${C.reset} (${sizeMB} MB)`);

    // Persist metadata to done/library.json
    const metaEntry = {
      audioId: id || null,
      taskId: taskId || null,
      filename,
      title: (title || safeName).trim(),
      prompt: prompt || '',
      style: style || '',
      lyrics: lyrics || '',
      duration: typeof duration === 'number' ? duration : null,
      imageUrl: imageUrl || null,
      model: model || null,
      instrumental: instrumental !== undefined ? Boolean(instrumental) : true,
      vocalGender: (vocalGender === 'm' || vocalGender === 'f') ? vocalGender : null,
      format: actualFormat,
      version: ver,
      size: stat.size,
      sizeMB,
      createdAt: new Date().toISOString(),
    };

    await updateLibrary((entries) => {
      const filtered = entries.filter(e => e.filename !== filename);
      filtered.unshift(metaEntry);
      return filtered;
    });

    return res.json({ success: true, filename, sizeMB, format: actualFormat });
  } catch (err) {
    if (partPath) {
      fsp.unlink(partPath).catch(() => {});
    }
    logError('Save', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Get app version (from package.json — single source of truth)
app.get('/api/version', (req, res) => {
  res.json({ version: pkg.version });
});

// List saved tracks in done/ folder (enriched with library.json metadata)
app.get('/api/saved-tracks', async (req, res) => {
  try {
    const [dirFiles, library] = await Promise.all([
      fsp.readdir(DONE_DIR),
      readLibrary(),
    ]);

    const metaMap = new Map(library.map(entry => [entry.filename, entry]));
    const audioFiles = dirFiles.filter(f => /\.(wav|mp3)$/i.test(f));

    const items = await Promise.all(
      audioFiles.map(async (filename) => {
        const filepath = path.join(DONE_DIR, filename);
        const stat = await fsp.stat(filepath);
        const meta = metaMap.get(filename) || {};
        const ext = path.extname(filename).toLowerCase();
        const inferredTitle = filename
          .replace(/\.(wav|mp3)$/i, '')
          .replace(/_V\d+( \(\d+\))?$/i, '');

        return {
          filename,
          title: meta.title || inferredTitle,
          prompt: meta.prompt || '',
          style: meta.style || '',
          lyrics: meta.lyrics || '',
          duration: meta.duration || null,
          imageUrl: meta.imageUrl || null,
          model: meta.model || null,
          instrumental: meta.instrumental !== undefined ? meta.instrumental : null,
          vocalGender: meta.vocalGender || null,
          format: meta.format || (ext === '.wav' ? 'wav' : 'mp3'),
          version: meta.version || null,
          size: stat.size,
          sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
          modified: stat.mtime.toISOString(),
          createdAt: meta.createdAt || stat.mtime.toISOString(),
          audioId: meta.audioId || null,
        };
      })
    );

    items.sort((a, b) => new Date(b.modified) - new Date(a.modified));
    return res.json({ success: true, files: items });
  } catch (err) {
    logError('SavedTracks', err.message);
    return res.json({ success: true, files: [] });
  }
});

// Delete a saved track from done/
app.delete('/api/saved-tracks/:filename', async (req, res) => {
  try {
    const resolved = resolveDoneFile(req.params.filename);
    if (!resolved) {
      return res.status(400).json({ success: false, error: 'Invalid filename' });
    }

    try {
      await fsp.unlink(resolved.filepath);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return res.status(404).json({ success: false, error: 'File not found' });
      }
      throw err;
    }

    await updateLibrary(entries => entries.filter(e => e.filename !== resolved.filename));
    logWarn('Delete', `Removed saved track: ${C.bold}${resolved.filename}${C.reset}`);
    return res.json({ success: true, filename: resolved.filename });
  } catch (err) {
    logError('Delete', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' || HOST === '127.0.0.1' ? 'localhost' : HOST;
  drawBox([
    `${C.bold}${C.cyan}\uD83C\uDFB5 Get Music From Suno v${pkg.version}${C.reset}`,
    ``,
    `${C.green}Server${C.reset}     http://${displayHost}:${PORT} (${HOST})`,
    `${C.blue}API Base${C.reset}   ${API_BASE}`,
    `${C.yellow}API Key${C.reset}    ${API_KEY ? API_KEY.slice(0, 6) + '••••••' : `${C.red}NOT SET!${C.reset}`}`,
    `${C.magenta}Tracks${C.reset}     ${DONE_DIR}`,
    ``,
    `${C.dim}Ready for music generation...${C.reset}`,
  ]);
});
