<p align="center">
  <img src="docs/media/banner.svg" alt="Stem Studio — Local GPU Audio Separation & A/B Comparison" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-F59E0B?style=flat-square&labelColor=0B0D10" alt="Version 1.0.0" />
  <img src="https://img.shields.io/badge/python-3.11%2B-3776AB?style=flat-square&labelColor=0B0D10" alt="Python 3.11+" />
  <img src="https://img.shields.io/badge/engines-RoFormer%20%2B%20FFmpeg-22C55E?style=flat-square&labelColor=0B0D10" alt="RoFormer + FFmpeg" />
  <img src="https://img.shields.io/badge/models-169%20Local%20AI-38BDF8?style=flat-square&labelColor=0B0D10" alt="169 Local AI Models" />
  <img src="https://img.shields.io/badge/platform-Windows%2011-CBD5E1?style=flat-square&labelColor=0B0D10" alt="Windows 11" />
  <img src="https://img.shields.io/badge/license-MIT-94A3B8?style=flat-square&labelColor=0B0D10" alt="MIT License" />
</p>

<p align="center">
  A native <strong>Windows 11 Desktop Studio</strong> for local GPU vocal, instrumental, and multi-stem separation.<br/>
  No cloud uploads, no per-minute credits — 169 local AI models, a synchronized Web Audio stem mixer, video-to-karaoke remuxing, and a live A/B Blind Test comparator.
</p>

<p align="center">
  <img src="docs/media/divider.svg" alt="" width="100%" />
</p>

## Why Stem Studio?

| | Cloud Stem Splitters | Legacy Desktop GUIs | **Stem Studio** |
| :--- | :---: | :---: | :---: |
| **100% Offline & Private** | — | ✓ | ✓ |
| **169 Models (BS-RoFormer, Mel-Band, Demucs, VR)** | — | ✓ | ✓ |
| **Synchronized Multi-Stem Web Audio Mixer** | Limited | — | ✓ |
| **Video-In → Vocals & Karaoke MP4-Out** | — | — | ✓ |
| **Live A/B Model Comparator + Blind Test** | — | — | ✓ |
| **Zero Subscription or Duration Caps** | — | ✓ | ✓ |

<p align="center">
  <img src="docs/media/divider-wave.svg" alt="" width="100%" />
</p>

## Interface Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Studio Console &amp; Dual-Waveform Scrubber</strong><br/>
      <sub>Synchronized 48 kHz stem playback, Solo/Mute faders, Video Stage, and Export Dock</sub><br/><br/>
      <img src="docs/media/showcase-studio.png" alt="Stem Studio Console" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>169-Model Local Library &amp; Downloader</strong><br/>
      <sub>Architecture tabs, stem chips, SDR sorting, and live WebSocket download progress</sub><br/><br/>
      <img src="docs/media/showcase-library.png" alt="169-Model Library" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Head-to-Head Model A/B Comparison</strong><br/>
      <sub>Published SDR/SIR/SAR/ISR deltas, inference speed, and live A−B diff auditioning</sub><br/><br/>
      <img src="docs/media/showcase-compare.png" alt="Model A/B Comparison" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>Unbiased Blind Test Mode</strong><br/>
      <sub>Masks model identities and benchmarks as Candidate X vs. Candidate Y until you vote</sub><br/><br/>
      <img src="docs/media/showcase-blind.png" alt="Blind Test Mode" width="100%" />
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/divider.svg" alt="" width="100%" />
</p>

## Core Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Dual-RoFormer Studio Ensemble</strong><br/>
      Blends <code>BS-RoFormer</code> (60%) and <code>Mel-Band RoFormer</code> (40%) at 48 kHz / 24-bit with automatic peak protection, FP16 autocast, and 4 GB VRAM safety.
    </td>
    <td width="50%" valign="top">
      <strong>169-Model Local Catalog</strong><br/>
      Search and filter across <code>MDXC</code>, <code>MDX</code>, <code>Demucs</code>, and <code>VR</code> architectures, sort by SDR, download with live progress, and manage disk cache in one click.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Sample-Accurate Web Audio Mixer</strong><br/>
      Zero-latency <code>AudioContext</code> playback with instant Solo (<code>S</code>), Mute (<code>M</code>), per-stem faders, live stereo meters, and <code>Original</code> / <code>Vocals</code> / <code>Music</code> switching.
    </td>
    <td width="50%" valign="top">
      <strong>A/B Comparator &amp; Blind Test</strong><br/>
      Compare any two models on SDR/SIR/SAR/ISR specs, run 30s or full-track GPU comparisons, audition <code>A − B Diff</code>, and promote your blind-test winner to Studio.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Video-In → Karaoke MP4-Out</strong><br/>
      Drop any <code>.mkv</code>, <code>.mp4</code>, or <code>.mov</code> to export 24-bit WAVs, 320 kbps MP3s, and lossless-video remuxed Vocals &amp; Karaoke MP4s with a synced video stage.
    </td>
    <td width="50%" valign="top">
      <strong>Native Windows 11 Desktop Shell</strong><br/>
      Embedded FastAPI + Edge WebView2 (<code>pywebview</code>) with dark DWM titlebar, hardware fader icon, native file picker, Explorer integration, and console-free launch.
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/divider-wave.svg" alt="" width="100%" />
</p>

## Keyboard Shortcuts

| Shortcut | Action | Shortcut | Action |
| :--- | :--- | :--- | :--- |
| <kbd>Space</kbd> | Play / Pause | <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> | Switch Original / Vocals / Music |
| <kbd>S</kbd> / <kbd>M</kbd> | Solo / Mute Active Stem | <kbd>A</kbd> <kbd>B</kbd> <kbd>O</kbd> <kbd>D</kbd> | Audition Model A / B / Original / Diff |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | Focus Model Library Search | <kbd>Shift</kbd>+<kbd>B</kbd> | Toggle Layout Stress Mode |

<p align="center">
  <img src="docs/media/divider.svg" alt="" width="100%" />
</p>

## Quick Start

### Prerequisites
- **Windows 11** with **Python 3.11+** (install [CUDA PyTorch](https://pytorch.org/get-started/locally/) first for NVIDIA GPU acceleration)
- **Node.js 20+** & **npm** (to build the frontend bundle)
- **FFmpeg** & **FFprobe** available on `PATH`

### Install & Build

```powershell
# 1. Clone the repository
git clone https://github.com/BMQ-1/stem-studio.git
cd stem-studio

# 2. Install Python dependencies (preserves your existing CUDA PyTorch build)
pip install -r requirements.txt

# 3. Build the frontend bundle (served directly by FastAPI & pywebview)
cd frontend
npm install
npm run build
cd ..
```

### Launch

```powershell
# Launch the native Windows 11 desktop app (console-free)
wscript.exe "Stem Studio.vbs"

# Or launch via PowerShell
.\start.ps1
```

<p align="center">
  <img src="docs/media/divider-wave.svg" alt="" width="100%" />
</p>

## Project Layout & Local API

```text
stem-studio/
├── backend/
│   ├── main.py              # FastAPI server, REST/WS routes, Range media streaming & SPA host
│   ├── engine.py            # Async GPU separation pipeline (RoFormer ensemble & custom models)
│   ├── models_manager.py    # 169-model catalog, disk cache tracking & WebSocket downloader
│   ├── compare_engine.py    # Sequential A/B GPU runner, A−B diff synthesis & telemetry
│   └── waveforms.py         # 200-bar normalized peak generator with disk cache
├── desktop/
│   ├── app.py               # pywebview Edge WebView2 shell, dark titlebar & native JsApi bridge
│   ├── make_icon.py         # Multi-size transparent Hardware Split Fader .ico/.png generator
│   └── stem_studio.ico      # Windows 11 multi-resolution icon (16..256 px)
├── frontend/
│   ├── public/              # favicon.svg & icon.png
│   └── src/
│       ├── components/      # HeaderBar, ProjectSidebar, ModelLibrary, CompareView, ExportDock
│       └── hooks/           # useStemAudioEngine, useCompareAudioEngine, useWebSocket
├── docs/media/              # SVG hero banner, section dividers & showcase screenshots
├── Stem Studio.vbs          # Console-free Windows launcher
├── start.ps1                # PowerShell launcher
└── requirements.txt         # Python runtime dependencies
```

Local endpoints served on `http://127.0.0.1:8765`:
- **Studio**: `GET /api/health` · `GET /api/presets` · `GET /api/jobs` · `POST /api/jobs` · `WS /ws/jobs/{id}`
- **Library**: `GET /api/models` · `POST /api/models/download` · `DELETE /api/models/{filename}` · `WS /ws/models`
- **Compare**: `GET /api/comparisons` · `POST /api/comparisons` · `WS /ws/comparisons/{id}`

<p align="center">
  <img src="docs/media/divider.svg" alt="" width="100%" />
</p>

<p align="center">
  <sub>MIT License · Built for local-first audio engineering</sub>
</p>
