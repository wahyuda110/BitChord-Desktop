<div align="center">

<img src="Logo.png" alt="BitChord Desktop Logo" width="112" />

# BitChord Desktop for Windows

**Audiophile Liquid Glass Music Player for Windows — built upon the open-source [BitChord](https://github.com/kushagrasinghx/BitChord) project**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-0078D6?style=for-the-badge&logo=windows)](https://github.com/wahyuda110/BitChord-Desktop/releases)
[![Version](https://img.shields.io/badge/Release-v1.14.0-ff385c?style=for-the-badge)](https://github.com/wahyuda110/BitChord-Desktop/releases/latest)
[![Build](https://img.shields.io/badge/Build-Gradle%20%2B%20Electron-22c55e?style=for-the-badge)](build.gradle.kts)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue?style=for-the-badge)](LICENSE)

[Download Latest Release](https://github.com/wahyuda110/BitChord/releases/latest) · [Official GitHub Fork (`wahyuda110/BitChord`)](https://github.com/wahyuda110/BitChord) · [Upstream BitChord (Android & Web)](https://github.com/kushagrasinghx/BitChord) · [Screenshots](#hd-preview-gallery) · [Build from Source](#build-from-source)

</div>

---

## About This Project & Upstream Attribution

**BitChord Desktop for Windows** ([`wahyuda110/BitChord`](https://github.com/wahyuda110/BitChord) · [`wahyuda110/BitChord-Desktop`](https://github.com/wahyuda110/BitChord-Desktop)) is a native Windows desktop port and audiophile edition derived from the official open-source **[BitChord](https://github.com/kushagrasinghx/BitChord)** project created by **Kushagra Singh** and the BitChord contributors.

- **Official Original Project (Android, Wear OS, TV & Web):** [https://github.com/kushagrasinghx/BitChord](https://github.com/kushagrasinghx/BitChord)
  The original BitChord pioneered a fast, privacy-respecting music experience combining YouTube Music, Spotify playlists, synchronized word-by-word lyrics, Listen Together parties, Automix DJ beat-matched transitions, and extensible Lossless Addons.
- **Official GitHub Fork (Windows Desktop Edition):** [https://github.com/wahyuda110/BitChord](https://github.com/wahyuda110/BitChord) (`forked from kushagrasinghx/BitChord`)
- **Standalone Desktop Release Mirror & Auto-Updater Feed:** [https://github.com/wahyuda110/BitChord-Desktop](https://github.com/wahyuda110/BitChord-Desktop)
  Ports the full BitChord experience into a standalone Windows `.exe` application (NSIS Installer & Portable executable built with Gradle + Electron) with a native desktop bridge (no browser extension required), **Refractive Liquid Glass UI**, Android-parity **Radio** & **Library / Your Listening Experience** views, **Offline FLAC / M4A / Opus Downloads & Local Music Scanner**, **20-Language Localization**, **Real-Time GitHub Update Checker**, and my own custom-built **10-Band Studio EQ**.

---

## Highlights & Custom Desktop Additions

### Custom 10-Band Studio EQ *(Custom Desktop Addition)*
Engineered specifically as a custom desktop addition for this Windows edition, the **Studio EQ** routes both live streams (YouTube Music / Lossless Addons) and local offline files through a unified **32-bit Float Web Audio DSP pipeline**:

- **Interactive Real-Time Frequency Response Diagram:** Drag control points directly on the smooth Catmull-Rom spline curve or scrub across bands in real time with a live FFT spectrum analyzer overlay.
- **Dedicated Rotary Tone & Spatial Controls:** Tactile **Bass** boost, **Treble** air/clarity, and **StereoX** stereo-width expansion knobs alongside precision 10-band ISO vertical faders (`31 Hz` – `16 kHz`).
- **16 Built-In Presets + Custom User Presets:** Includes *Flat*, *Bass & Treble*, *Bass Extreme*, *Hi-Res Reference*, *Live Stage*, *Bass Punch*, *Vocal Clear*, *Treble Clear*, *Rock*, *Electronic*, *Hip-Hop*, *Acoustic*, *Jazz*, *Classical*, *Loudness*, and *Late Night*, plus instant custom preset saving.
- **Auto-Headroom Preamp & Brickwall Limiter:** Automatic gain staging paired with a `-1.0 dBFS` anti-clipping brickwall ceiling so heavy bass boosts never distort.
- **Live Audio Signal & DSP Telemetry:** Real-time codec, bit depth, sample rate, bitrate, channel layout, output clock, and latency inspector right next to the equalizer.

### Core BitChord & Windows Desktop Features
- **Refractive Liquid Glass Desktop UI:** Frameless Windows title bar with integrated controls, translucent glass sidebar & floating player pill, GPU-optimized pre-blurred artwork ambient glow, smooth scrolling, and draggable pop-up windows.
- **YouTube Music & Spotify Integration:** Native desktop sign-in for YouTube Music and Spotify (zero browser extensions needed), synced playlists, liked songs, listening history, and optional Apple Music animated artwork.
- **Personalized Radio Hub:** Android-parity Radio page featuring *My Supermix*, *Liked Music* signature stations, *Your Mixes* (`My Mix 1–6`), and mood mix shelves.
- **Unified Library & *Your Listening Experience*:** Embossed metallic stat cards (*Minutes Listened*, *Top Song*, *Top Artist*, *Top Album*), hairline shortcuts to *Downloads*, *Local Music*, and *Spotify*, plus *Playlists*, *Artists*, and *Albums* carousels.
- **Multi-Source Search:** Single unified search bar with an inline source switcher for **YouTube Music**, **Spotify** (songs, albums, playlists, or direct Spotify links), and **Addons**.
- **Lossless / Hi-Res Addons & Spine JS Modules:** Supports Android-compatible BitChord HTTP Addons (including optional API Key / Bearer Token authentication), Android Spine JS Module indexes (`index.json`), and a built-in **JioSaavn (320 kbps AAC)** provider, with strict remix/artist matching so YouTube remixes and covers never get swapped with the wrong studio recording.
- **Offline Downloads & Local Music Scanner:** Downloads CMAF DASH/HLS and direct streams into genuine seekable `.flac`, `.m4a`, or `.opus` files with embedded cover art and `.lrc` synced lyrics, plus recursive local folder scanning into your Library.
- **Full-Screen & Floating Synced Lyrics:** Word-by-word and line-synced lyrics in full-screen view, side panel, or a resizable, draggable, always-on-top floating karaoke pop-up.
- **Automix, Listen Together & Discord Rich Presence:** Beat-matched DJ transitions, crossfade, synchronized listening rooms with friends, and real-time Discord status.
- **20-Language Localization & Real-Time Update Checker:** Switch between 20 interface languages (English default) with synchronized YouTube Music catalog localization, and check for new releases in real time directly from **About BitChord**.

---

## HD Preview Gallery

### 1. Home Feed & Liquid Glass Floating Player
Personalized *Recently Played*, *Song mixes*, and *Listen again* shelves framed by a translucent Liquid Glass sidebar, ambient artwork wash, and a floating glass player pill.

![BitChord Desktop — Home](docs/screenshots/01-home.png)

### 2. Full-Screen Now Playing & Synchronized Lyrics
Immersive full-screen player with dynamic blurred artwork, **High quality** audio pipeline inspection pill, transport controls, and smooth line-synced lyrics.

![BitChord Desktop — Full-Screen Now Playing & Lyrics](docs/screenshots/02-now-playing-lyrics.png)

### 3. Dynamic Mesh Backdrop & Word-by-Word Karaoke Lyrics
Live album-colored mesh gradient backdrop paired with syllable-accurate word-by-word karaoke highlighting, queue context indicator (*Playing from Your Top Songs 2023*), and one-click audio pipeline inspection.

![BitChord Desktop — Word-by-Word Karaoke Lyrics & Dynamic Mesh Backdrop](docs/screenshots/09-word-synced-lyrics.png)

### 4. Docked Liquid Glass Side Panel — Live Duet & Word-Synced Lyrics While Browsing
Keep browsing Home, Trending songs, and Community playlists while a translucent Liquid Glass side panel docks seamlessly on the right with quick tabs for **Info**, **EQ**, **Lyrics**, and **Queue**. Supports real-time syllable-synced karaoke fill, right-aligned duet/second-vocalist lines (*Billie Eilish & Khalid — lovely*), one-click pop-out to the floating always-on-top karaoke window, and automatic re-centering of the floating player pill.

![BitChord Desktop — Docked Side Panel & Duet Word-Synced Lyrics](docs/screenshots/10-docked-sidepanel-lyrics.png)

### 5. Personalized Radio & Mood Mixes
Android-parity Radio hub featuring *My Supermix* and *Liked Music* signature tiles, personalized *Your Mixes* (`My Mix 1–6`), and curated mood stations such as *Chill* and *Focus*.

![BitChord Desktop — Radio](docs/screenshots/03-radio.png)

### 6. Unified Library & Embossed *Your Listening Experience* Cards
Library hub highlighting your listening stats on embossed cards (*Minutes Listened*, *Top Song*, *Top Artist*, *Top Album*), quick links to *Downloads*, *Local Music*, and *Spotify*, followed by your *Playlists* and *Artists*.

![BitChord Desktop — Library](docs/screenshots/04-library-experience.png)

### 7. Multi-Source Search (YouTube Music · Spotify · Addons)
Unified search bar with an inline dropdown to switch seamlessly between **YouTube**, **Spotify**, and **Addons**, plus rich *Moods & moments* and *Genres* browse grids.

![BitChord Desktop — Multi-Source Search](docs/screenshots/05-multi-source-search.png)

### 8. BitChord Lossless Addons & Quality Matching
Manage Android-compatible HTTP Addons, Spine JS Module indexes, and the built-in JioSaavn 320 kbps AAC provider with quality selection, lossless output toggle, strict duration/artist match controls, and live quick-test search.

![BitChord Desktop — Addons Manager](docs/screenshots/06-lossless-addons.png)

### 9. Custom 10-Band Studio EQ & Real-Time Audio Signal Telemetry *(Custom Addition)*
Custom-engineered desktop **Studio EQ** with a draggable real-time frequency response curve, live spectrum visualization, **Bass / Treble / StereoX** rotary knobs, 10-band vertical faders, 16 presets + custom preset saving, Preamp & Brickwall Limiter, and live **Audio Signal** telemetry.

![BitChord Desktop — Custom Studio EQ](docs/screenshots/07-studio-eq.png)

### 10. Settings, 20-Language Support & Integrations
Configure App Language (20 languages, English default), YouTube Music & Spotify sign-in, Discord Rich Presence, Desktop Bridge status, Apple Music artwork enhancements, Listen Together, playback crossfade/Automix, and offline storage folders.

![BitChord Desktop — Settings](docs/screenshots/08-settings-localization.png)

---

## Download & Install (Windows)

1. Go to the **[Latest Release](https://github.com/wahyuda110/BitChord-Desktop/releases/latest)**.
2. Download either:
   - **`BitChord-Setup-1.14.0.exe`** — Standard Windows NSIS Installer (recommended; creates Start Menu & Desktop shortcuts and preserves your local data across updates).
   - **`BitChord-1.14.0-portable.exe`** — Single-file portable Windows executable.
3. Launch **BitChord** and sign in to your own YouTube Music / Spotify / Discord accounts in **Settings** (optional — local music, radio, and addons also work independently).

> **Clean Release & Privacy Guarantee**
> This repository and its prebuilt releases are **100% clean**: zero user accounts, cookies, session tokens, or private addon URLs are embedded anywhere in the source code or installers. All sign-in sessions and preferences are stored strictly locally on your PC under `%APPDATA%\@bitchord\desktop`.

---

## Build from Source

### Prerequisites
- **Windows 10 / 11 (x64)**
- **Node.js 20+** with Corepack (`pnpm`)
- **Java JDK 17+** (for the Gradle wrapper `gradlew.bat`)

### Build Commands
```powershell
git clone https://github.com/wahyuda110/BitChord-Desktop.git
cd BitChord-Desktop

# Run typecheck, unit tests, production web & desktop bundles, Windows NSIS/Portable packaging, and runtime verification
.\gradlew.bat clean build --console=plain
```

Packaged Windows executables are written to `dist-windows/`:
- `dist-windows\BitChord-Setup-1.14.0.exe`
- `dist-windows\BitChord-1.14.0-portable.exe`

To run typecheck and unit tests individually:
```powershell
corepack pnpm --dir web -r typecheck
corepack pnpm --dir web --filter @bitchord/app test
```

---

## Architecture Overview

| Directory | Purpose |
| :--- | :--- |
| `web/app/` | React + TypeScript + Tailwind v4 renderer UI, Shaka/YouTube playback engine, Custom 10-Band Studio EQ DSP, Radio, Library, Addons, Lyrics, and 20-language i18n |
| `web/desktop/` | Electron main process, native IPC desktop bridge, YouTube Music / Spotify / Discord auth & RPC, CMAF FLAC downloader, Spine JS Module sandbox, and local loopback media server |
| `web/shared/` | Shared TypeScript bridge protocol definitions between renderer and desktop host |
| `packages/` | Isolated addon bridge & audio container inspection/probing packages |
| `build.gradle.kts` | End-to-end Gradle build orchestration (`generateIcons`, `typecheck`, `testWeb`, `buildWeb`, `buildDesktop`, `packageWindows`, `verifyRuntime`) |

---

## Credits & License

- **Original BitChord Project:** Created by [Kushagra Singh (`kushagrasinghx`)](https://github.com/kushagrasinghx/BitChord) and contributors.
- **Windows Desktop Edition & Custom Studio EQ:** Ported and extended by [Wahyuda (`wahyuda110`)](https://github.com/wahyuda110/BitChord) ([`BitChord` Fork](https://github.com/wahyuda110/BitChord) · [`BitChord-Desktop`](https://github.com/wahyuda110/BitChord-Desktop)).
- **License:** Distributed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for full terms.
