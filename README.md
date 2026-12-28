# Floating Lyrics

<div align="center">

  <strong>A lightweight floating lyrics application for desktop.</strong>

  <br>

  Display synchronized lyrics in a clean, transparent overlay while enjoying your favorite music.

  <br><br>

  <img src="https://img.shields.io/badge/Rust-000000?style=flat&logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/Tauri-24C8DB?style=flat&logo=tauri&logoColor=white" alt="Tauri">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Platform-Windows-blue?style=flat&logo=windows&logoColor=white" alt="Windows">

</div>

---

## Overview

Floating Lyrics is a desktop application designed to bring lyrics directly to your screen without interrupting your workflow.

Built with **Rust, Tauri, and TypeScript**, it combines a lightweight desktop architecture with a customizable floating lyrics experience.

The project aims to provide a simple and visually appealing way to display lyrics alongside music playback.

## Screenshots

| Dashboard | Floating Overlay |
|:---:|:---:|
| ![Dashboard](docs/images/dashboard.png) | ![Floating Overlay](docs/images/overlay.png) |

## Features

### Standard Mode
- Spotify-style two-line lyrics display.
- Synchronized lyrics playback.
- Transparent floating overlay.
- Always-on-top overlay.

### Kinetic Mode
- Expressive kinetic typography.
- Continuous motion animations.
- Dynamic text composition.
- Animated graphic accents.
- Customizable motion settings.
- Responsive overlay scaling.

### Media Integration
- Automatic media detection through Windows GSMTC.
- Lyrics retrieval through LRCLIB.
- Synchronized lyric playback.

### Customization
- Typography and visual settings.
- Motion speed and intensity.
- Overlay size and positioning.
- Transparent background for OBS Window Capture.

> Note: Feature availability may vary depending on the current development version.

## Tech Stack

| Technology | Purpose |
|---|---|
| Rust | Backend |
| Tauri | Desktop framework |
| TypeScript | Frontend logic |
| HTML & CSS | User interface |
| Vite | Development and build tooling |
| Windows GSMTC | Media session detection |

## Installation

### Download

1. Visit the [Releases](https://github.com/Naufall-cmyk/floating-lyrics/releases/tag/v1.0.0) page.
2. Download the latest available Windows installer.
3. Install and launch Floating Lyrics.

### Build from Source

**Requirements**
- Node.js
- npm
- Rust toolchain
- Windows development environment

**Steps**

```bash
git clone https://github.com/Naufall-cmyk/floating-lyrics.git

cd floating-lyrics

npm install

npm run tauri dev
```

For production builds:

```bash
npm run tauri build
```

## Project Status

Floating Lyrics is currently under active development.

Features, interface design, and internal architecture may change between releases.

## Roadmap

- [ ] Improve lyrics synchronization
- [ ] Enhance floating overlay customization
- [ ] Improve media player compatibility
- [ ] Refine user interface and experience
- [ ] Expand lyrics source integration
- [ ] Improve performance and stability

## Contributing

Contributions, bug reports, and feature suggestions are welcome.

If you want to contribute:

1. Fork this repository.
2. Create a feature branch.
3. Commit your changes.
4. Open a Pull Request.

Please check the existing Issues before submitting major changes.

## License

This project is distributed under the terms of the license specified in the [LICENSE](LICENSE) file.

---

<p align="center">
  Made with Rust and TypeScript.
</p>