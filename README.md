<div align="center">

# ITACHI Mobile

**A mobile-first personal AI assistant that you talk to or type to — adapted from [antiitachi](https://github.com/aaroh544-coder/antiitachi)**

![Mobile PWA](https://img.shields.io/badge/Mobile-PWA%20%7C%20Android%20%7C%20iOS-80DBED)
![.NET 10 Cross-Platform](https://img.shields.io/badge/Itachi.Core-.NET%2010%20cross--platform-512BD4)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

### [Download Android APK (v0.9.0-mobile.2)](https://github.com/aaroh544-coder/antimobileitachi/releases/latest)

</div>

ITACHI Mobile adapts the desktop ITACHI assistant to run **standalone on phones** (Android APK & installable iOS/Android PWA), with optional **Bring-Your-Own-AI** keys, optional **end-to-end encrypted PC sync**, Capacitor packaging, and a cross-platform `Itachi.Core` (`net10.0`) library.

> Based on the unofficial open-source fan project ITACHI. Please read [NOTICE.md](NOTICE.md) regarding the name and third-party notices.

## What changed for mobile

1. **Standalone mobile PWA in [`mobile/`](mobile/)**
   - **Works offline without a PC:** Installable on Android Chrome and iOS Safari (`manifest.webmanifest`, `sw.js`, PNG app icons, safe-area insets).
   - **Fast-path intent router (`mobile/js/intents.js`):** Port of `src/Itachi.Core/Mind/Intents.cs` for English, Hindi, and Hinglish (`add task: edit video tomorrow 5 pm`, `kal 6 baje call Rahul yaad dila dena`, `aaj ka plan`, `remember that ...`, `... ho gaya`, `undo`, `stop`, `resume`).
   - **Talk or type (`mobile/js/voice.js`):** Web Speech API voice input and optional spoken replies.
   - **Bring Your Own AI (`mobile/js/ai.js`):** Optional Google Gemini, OpenAI, OpenRouter, Groq, Anthropic, or custom OpenAI-compatible URL (Ollama / LM Studio). Tool calling lets the model manage tasks and memory, with destructive actions gated by Guardian.
   - **Guardian & hash-chained ledger (`mobile/js/store.js`):** Emergency stop button, confirmation bar before deleting data, append-only SHA-256 hash-chained action history with in-app verification, and JSON backup export/import.
   - **ITACHI design system (`mobile/styles.css`):** `#0d0f11` ground, Anek typeface (Latin + Devanagari), thin live signal line, original 9-leaf Aperture & MIT-licensed golden Deep Focus animation, synthesized Web Audio cues (`mobile/js/sound.js`), and Less motion toggle.
   - **Optional encrypted PC sync (`mobile/js/box.js`):** Compatible with the desktop app's HKDF-SHA256 + AES-256-GCM pairing links (`#k=<43-char-key>`) and Cloudflare Worker node in `cloud/`.
2. **Native Android / iOS packaging config**
   - [`mobile/capacitor.config.json`](mobile/capacitor.config.json) and [`mobile/package.json`](mobile/package.json) wrap the exact same `mobile/` app into Android/iOS projects with Capacitor.
3. **Cross-platform `Itachi.Core` (`net10.0`)**
   - Updated [`Directory.Build.props`](Directory.Build.props) and [`src/Itachi.Core/Itachi.Core.csproj`](src/Itachi.Core/Itachi.Core.csproj) so the C# core library targets cross-platform `net10.0` (instead of being locked to `net10.0-windows10.0.22621.0` / `x64`), allowing Linux, macOS, Android, iOS, and Windows builds.
4. **Windows installer omitted**
   - The 90 MB Windows executable (`release/ITACHI-Setup-0.9.0.exe`) is not copied into this mobile repository; Windows desktop builds remain in `antiitachi`.

## Run ITACHI Mobile

```bash
cd mobile
node serve.mjs 4173
```

Open `http://localhost:4173` (or host `mobile/` on any static HTTPS host such as GitHub Pages, Cloudflare Pages, Netlify, or Vercel).

### Install on your phone

- **Android (Chrome):** Open the hosted HTTPS URL → Menu → **Add to Home screen** / **Install app**.
- **iOS (Safari):** Open the hosted HTTPS URL → Share → **Add to Home Screen**.

### Wrap as a native Android APK or iOS app (Capacitor)

```bash
cd mobile
npm install -D @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npm run cap:add:android   # or cap:add:ios (macOS required for iOS)
npm run cap:sync
npm run cap:open:android  # opens Android Studio to build APK/AAB
```

## Run tests & builds

```bash
# Mobile unit tests (EN/HI/Hinglish intents, date parser, E2E encryption box)
node tests/mobile-unit.mjs

# Cross-platform .NET Core library build (Linux / macOS / Windows)
dotnet build src/Itachi.Core/Itachi.Core.csproj -c Release
```

## Optional: connect to desktop Windows ITACHI

The original Cloudflare Worker mailbox in [`cloud/`](cloud/) is preserved unchanged. Follow [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md#your-phone-about-15-minutes-once), then enter your node URL and 43-character pairing key in **Settings → PC sync** (or open a `#k=...` pairing link).

## Repository layout

| Path | What it is |
|---|---|
| `mobile/` | Standalone installable mobile PWA + Capacitor config + static server |
| `cloud/` | Optional Cloudflare Worker E2E-encrypted PC mailbox & original companion client |
| `src/Itachi.Core/` | Cross-platform `net10.0` C# core (intents, planner, guardian, SQLite store, synth) |
| `src/Itachi.Shell`, `Hands`, `Spatial`, `Service`, `Control`, `Cli`, `Setup` | Original desktop Windows source copied from `antiitachi` |
| `assets/`, `docs/`, `tests/` | Original fonts, sounds, docs, and test suites (plus `tests/mobile-unit.mjs`) |

## Privacy

- All tasks, notes, chat history, ledger entries, and API keys live locally in the device's `localStorage`.
- Nothing leaves the phone unless you configure an AI provider key or PC sync node.
- Action history is append-only and SHA-256 hash-chained; tap **Memory → History → Verify** to check integrity.

## Licence

MIT Licence ([LICENSE](LICENSE)). See [NOTICE.md](NOTICE.md) and [docs/THIRD_PARTY_LICENSES.md](docs/THIRD_PARTY_LICENSES.md) for name and third-party notices.
