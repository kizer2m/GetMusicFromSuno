# 🎵 Get Music From Suno — AI Music Generator

[![Version](https://img.shields.io/badge/version-1.10.0-purple.svg)](https://github.com/kizer2m/GetMusicFromSuno)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-brightgreen.svg)](https://nodejs.org/)
[![Suno API](https://img.shields.io/badge/Suno_API-v6-blue.svg)](https://sunoapi.org)

> **Generate AI music from text prompts using the Suno API.** A self-hosted web application with a premium dark/light UI, built-in playlist, WAV/MP3 download, and audio player. No frameworks — pure vanilla JavaScript.

---

## ✨ What Is This?

**Get Music From Suno** is an open-source, self-hosted web interface for the [Suno AI](https://suno.com) music generation API. Describe the music you want in plain text — the AI creates full songs with vocals, instrumentals, and lyrics in seconds.

**Use cases:**
- 🎶 Generate royalty-free background music for videos
- 🎙️ Create AI-generated songs for podcasts, YouTube, TikTok
- 🎧 Prototype music ideas with text descriptions
- 🎹 Batch-generate multiple song variations from one prompt

---

## 🚀 Key Features

| Feature | Description |
|---------|-------------|
| **Text-to-Music & Custom Mode** | Simple text prompt or Custom Mode with Title, Style tags + presets, and custom Lyrics |
| **Saved Library** | Browse, search, play directly from disk, download, or delete tracks saved in `done/` |
| **Instrumental & Vocal Toggles** | Choose Instrumental, Male, Female, or both (random per song) — English lyrics by default with vocal timbre matched to the genre |
| **Suno V6 / V6 Wild / V6 Mini (+ Legacy)** | Choose from the V6 model family (`V6`, `V6_WILD`, `V6_MINI`) or legacy models (`V5.5`–`V4`) |
| **Model Tooltips** | Hover any model for a description of its capabilities |
| **WAV + MP3 Download** | Lossless WAV or compressed MP3 — automatic conversion with safe filename collision handling |
| **Built-in Audio Player** | Play, pause, skip, seek (mouse & touch), ±10s, repeat modes, volume slider, keyboard shortcuts |
| **Batch Generation & Stop** | Generate 1–20 songs per prompt with instant Stop/Cancel protection |
| **Auto-Save to Disk** | Atomic streamed saves (`TrackName_V1.wav`) with metadata persisted in `done/library.json` |
| **Track Details & Lyrics Modal** | Inspect generated lyrics, prompt, tags, copy text, or reuse settings in one click |
| **Dark / Light Theme** | Toggle with sun/moon icon, settings persisted in browser |
| **Real-time Progress & Toasts** | Live progress bar, status updates, and toast notifications |
| **API Credit Balance** | Monitor and click to refresh remaining Suno API credits |
| **Detailed Console Logging** | Track info, tags, duration, model, watermark removal status |
| **Cross-platform** | Windows (`start.bat`) + macOS/Linux (`start.sh`) with safe port-only cleanup |
| **No Build Step** | Pure vanilla HTML/CSS/JS — just `npm start` |

---

## 📸 Screenshots

<table>
  <tr>
    <td align="center"><strong>🌙 Dark Theme</strong></td>
    <td align="center"><strong>☀️ Light Theme</strong></td>
  </tr>
  <tr>
    <td><img src="screenshots/dark-theme.png" width="480" alt="Dark Theme"></td>
    <td><img src="screenshots/light-theme.png" width="480" alt="Light Theme"></td>
  </tr>
</table>

---

## 🛠️ Tech Stack

- **Backend:** Node.js + Express.js
- **Frontend:** Vanilla HTML / CSS / JavaScript (no frameworks)
- **API:** [Suno AI](https://suno.com) via [sunoapi.org](https://sunoapi.org)
- **Font:** Inter (Google Fonts)
- **Design:** CSS Custom Properties, dark/light theme, responsive layout

---

## 📦 Prerequisites

- **[Node.js](https://nodejs.org/)** v18 or higher (includes npm)
- **API Key** from [sunoapi.org](https://sunoapi.org)

---

## ⚡ Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/kizer2m/GetMusicFromSuno.git
cd GetMusicFromSuno

# 2. Run the start script for your platform
```

| Platform | Command |
|----------|---------|
| **Windows** | Double-click `start.bat` |
| **macOS / Linux** | `chmod +x start.sh && ./start.sh` |

> **First run:** The script will automatically create a `.env` file and open it in an editor.  
> Paste your **Suno API key** (get one at [sunoapi.org](https://sunoapi.org)), save the file, and **re-run the script**.

The start scripts automatically:
- ✅ Verify Node.js and npm installation
- ✅ Create `.env` with a template on first launch
- ✅ Install missing dependencies
- ✅ Validate `.env` configuration
- ✅ Kill existing processes on port 3000
- ✅ Start server and open browser at `http://localhost:3000`

---

## ⚙️ Configuration

The `.env` file is **created automatically** when you run `start.bat` (Windows) or `start.sh` (Linux/macOS) for the first time.

If for some reason it was not created, create it **manually** in the project root with the following contents:

```env
SUNO_API_KEY=your_api_key_here
SUNO_API_BASE=https://api.sunoapi.org/api/v1
PORT=3000
```

Replace `your_api_key_here` with your actual API key from [sunoapi.org](https://sunoapi.org), then re-run the start script.

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `SUNO_API_KEY` | ✅ Yes | — | Your API key from [sunoapi.org](https://sunoapi.org) |
| `SUNO_API_BASE` | No | `https://api.sunoapi.org/api/v1` | API base URL |
| `PORT` | No | `3000` | Local server port |

---

## 🎮 Controls

| Element | Action |
|---------|--------|
| Prompt textarea | Describe the music you want |
| Song count (+/-) | Set how many songs to generate (1–20) |
| Model selector | Choose Suno model (V6, V6 Wild, V6 Mini + Legacy V5.5–V4) — hover for details |
| Format selector | Choose WAV (lossless) or MP3 |
| ⚡ Generate | Start AI music generation |
| 🔄 Reset | Clear prompt, playlist, and counters |
| Double-click track | Play selected track |
| ⏮ ⏪ ▶️ ⏩ ⏭ | Prev, -10s, Play/Pause, +10s, Next |
| Seek bar | Click or drag to jump to any position |
| 🔊 Volume | Mute/unmute toggle |
| ☀️ / 🌙 Theme | Switch between dark and light mode |

---

## 🔄 WAV Conversion Pipeline

```
Text Prompt → Suno API → MP3 (default)
                           ↓ (if WAV selected)
                     Wait for SUCCESS
                           ↓
                     POST /wav/generate (15s delay)
                           ↓
                     Poll /wav/record-info
                           ↓
                     WAV URL → Download & Save
```

- Automatic retry (3 attempts with exponential backoff)
- Fallback to MP3 if WAV conversion fails

---

## 📁 Project Structure

```
GetMusicFromSuno/
├── server.js          # Express backend, API proxy, styled console
├── public/
│   ├── index.html     # Single-page application
│   ├── style.css      # Design system (dark + light themes)
│   └── app.js         # Frontend logic (generation, player, playlist)
├── done/              # Auto-saved tracks (TrackName_V1.wav, etc.)
├── start.bat          # Windows start script
├── start.sh           # macOS/Linux start script
├── .env               # API key configuration (not committed)
├── package.json       # Dependencies, scripts, and VERSION (single source of truth)
└── README.md          # This file
```

---

## 📋 Changelog

### v1.10.0
- **Suno V6 Model Family:** Added `V6` (default flagship), `V6_WILD` (experimental), and `V6_MINI` (fast & light) models with `NEW` badges and hover descriptions
- **Legacy Models Section:** Kept `V5.5`, `V5`, `V4.5 Plus`, `V4.5 All`, `V4.5`, and `V4` in a dedicated `Legacy Models` group below a separator for backward compatibility
- **V6 Support Updates:** Increased Custom Mode Style input limit to 1,000 characters, updated backend default model to `V6`, and added V6 model codename mappings (`chirp-hawk`, `chirp-hawk-wild`, `chirp-goose`) to server console logs

### v1.9.0
- **Male / Female Vocal Toggles:** Added `Male` and `Female` toggles right beside `Instrumental` with smart coupling (both enabled = random male/female vocal selection per song; one enabled = that vocal; unchecking both re-enables Instrumental)
- **Style-Matched English Vocals:** Vocal tone, timbre, and singing style are automatically matched to the music genre (Jazz, Pop, Rock, Metal, R&B/Soul, Blues, Hip-Hop, Folk, Electronic, Lo-Fi, Cinematic, Latin, Country, Reggae, Gospel, or auto-matched) with English lyrics by default unless another language is requested
- **Custom & Simple Mode Support:** Passes native `vocalGender` (`m`/`f`) + enriched style in Custom Mode, and style-matched vocal prompt direction in Simple Mode; saves vocal gender metadata in `done/library.json` and displays it in Track Details modal

### v1.8.0
- **Custom Mode:** Switch between Simple and Custom modes with Title, Style/Genre + quick preset chips, and custom Lyrics
- **Saved Library Tab:** Browse, search, play directly from disk (`Range`-enabled), download, or delete previously saved tracks from `done/` (`done/library.json` metadata)
- **Reliable Generation & Cancellation:** Added **Stop** button + `AbortController` / session tracking so Stop and Reset immediately cancel queued requests, polling, and pending WAV timers
- **Bug Fixes:** Fixed stuck `V2` tracks after `FIRST_SUCCESS`, fixed `dblclick` listener leak on playlist updates, fixed filename collision skipping new tracks, added missing `.shake` validation animation, added polling & API timeouts, and reset artwork when switching to tracks without covers
- **Player & UX Upgrades:** Volume slider, Repeat modes (Off / All / One), touch-friendly Pointer seek bar, Track Details & Lyrics modal, track row action buttons (Play, Details, Reuse, Download, Delete), Toast notifications, persisted settings (`localStorage`), and keyboard shortcuts (`Space`, `←/→`, `↑/↓`, `M`, `Ctrl+Enter`)
- **Backend & Scripts Hardening:** Streaming `/api/proxy-audio` with HTTP `Range` support, atomic streamed disk writes, SSRF URL validation, localhost bind + CORS restriction, and safe port-only process cleanup in `start.bat` and `start.sh` (respects `PORT` from `.env`)

### v1.7.0
- Added Instrumental checkbox toggle (checked by default for pure music without vocals, unchecked for songs with vocals and lyrics)
- Updated server console logging to display `Instrumental: Yes/No` status

### v1.6.2
- Enhanced server console logging for API status polling
- Detailed track info: title, duration, tags, model name, creation time
- Watermark removal status log (source vs processed audio URL comparison)
- Task type and generation parameters displayed in console
- Error details (errorCode + errorMessage) logged for failed tasks
- All status transitions logged: PENDING, TEXT_SUCCESS, SUCCESS, FIRST_SUCCESS, errors

### v1.6.1
- Custom model dropdown with hover tooltips showing model descriptions
- Smart tooltip positioning (auto-flips near viewport edge)
- Updated screenshots with new UI

### v1.6.0
- Model selector updated to match sunoapi.org API: V5.5, V5, V4.5 Plus, V4.5 All, V4.5, V4
- Removed unsupported V3.5 model, added V5, V4.5 Plus, V4.5

### v1.5.0
- 🌓 Dark/Light theme toggle with sun/moon icon
- Theme persists across sessions (localStorage)
- Centralized version from `package.json` — auto-propagates to server, frontend badge, and start scripts
- `/api/version` endpoint for dynamic version display
- Fixed version mismatch in UI
- Smooth CSS transitions on theme switch

### v1.4.0
- Versioned filenames: `TrackName_V1.wav`, `TrackName_V2.wav`
- Fixed WAV pipeline: correct polling (wait for full SUCCESS)
- Fixed infinite polling bug (variable scoping)
- Added retry logic for WAV conversion (3 attempts)
- Start scripts kill existing port 3000 process

### v1.3.0
- Fixed WAV conversion pipeline (correct API field mapping)
- Styled server console with ANSI colors and icons
- Start scripts now verify all dependencies

### v1.2.0
- WAV/MP3 format selector
- Dynamic format badges in player and playlist

---

## 🤝 Contributing

Contributions are welcome! Feel free to open issues or submit pull requests.

---

## 📄 License

MIT — free for personal and commercial use.

---

## 🔑 Keywords

`suno` `suno-api` `ai-music` `ai-music-generator` `music-generator` `text-to-music` `suno-ai` `music-creation` `ai-song-generator` `wav-converter` `mp3-download` `audio-player` `web-audio` `nodejs` `express` `vanilla-javascript` `self-hosted` `open-source` `dark-theme` `light-theme`
