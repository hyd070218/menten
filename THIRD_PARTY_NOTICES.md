# Third-party notices

This distribution contains or uses the following components. Copyright remains with their respective owners. Exact license texts are included in `licenses/` where redistribution requires or benefits from them.

## Runtime components distributed in the portable ZIP

| Component | Version | License | Purpose |
| --- | ---: | --- | --- |
| Online speech engine (`src/windows/edge-engine.js`, `edge-drm.js`) | Protocol port of edge-tts 7.4.2 | GNU AGPL-3.0 (port of LGPL-3.0 code) | Native online voice list and speech synthesis; Sec-MS-GEC token generation follows edge-tts 7.4.2 |
| eSpeak NG (Echogarden Emscripten port) | 0.3.5 | GPL-3.0 | Embedded offline Mandarin and English synthesis |
| Node.js Windows x64 | 22.16.0 | MIT plus bundled third-party licenses | Portable backend runtime |
| FFmpeg Windows x64 | Package 4.1.0 / build f22fcd4 | GPL-3.0 | Decode, trim, concatenate, mix and encode audio |
| go-webview2 | 56598839c808 | MIT | Native Windows WebView2 GUI wrapper |
| go-winloader | c1995be93bd1 | ISC | Loads the bundled WebView2Loader DLL |
| Microsoft WebView2 SDK loader files | Bundled through go-webview2 | BSD-3-Clause-style Microsoft license | WebView2 loader and SDK interop |
| golang.org/x/sys | beda7e5e158e | BSD-3-Clause | Windows system calls used by the launcher |
| https-proxy-agent | 7.0.6 | MIT | Explicit HTTPS proxy support |
| ws | 8.21.0 | MIT | WebSocket runtime |
| word-extractor | 1.0.4 | MIT | DOC/DOCX text extraction |

## Build-time components

| Component | Version | License | Purpose |
| --- | ---: | --- | --- |
| esbuild | 0.28.1 | MIT | JavaScript bundling |
| resedit | 3.0.2 | MIT | Windows icon/resource editing |
| png-to-ico | 3.0.2 | MIT | ICO generation |
| pngjs | 7.0.0 | MIT | PNG processing |
| Go toolchain | Build environment | BSD-3-Clause | Windows launcher compilation |

## Built-in sound library

The built-in cue and music library (`library/` in the portable build, `assets/library/` in the source) contains 36 short sounds and music beds. Every item is either released under CC0 1.0 or is a public-domain recording:

- Freesound (CC0 1.0): MatthewWong, nigelcoop, nachosose, plasterbrain, 5ro4, Khrinx, domrodrig, AlaskaRobotics, BOSS MUSIC, NenadSimic, Thejack288, Bertsz, ehohnke, LuizMouraBr and one sound from a deleted account.
- OpenGameArt (CC0 1.0): cynicmusic, omfgdude, TAD, extenz.
- Wikimedia Commons: Kimiko Ishizaka – Goldberg Variations Aria and Well-Tempered Clavier Prelude in C (CC0 1.0); PLATO GSW – Minuet in G, BWV Anh. 114 (CC0 1.0); Clair de Lune, Musopen – Morning (Grieg) and Robin Alciatore – Gymnopédie No. 1 (public domain).
- Chimes marked 声序原创合成 were synthesised for this project (`scripts/library/synth-chimes.py`) and are released under CC0 1.0.

The per-file list with source links is in `library/CREDITS.md` (`assets/library/CREDITS.md`).

## Source and copyleft notes

- The application source archive includes the online speech engine, the offline worker and all build scripts. Version 4.0.0 replaces the earlier modified edge-tts-universal core (and its axios, cross-fetch, isomorphic-ws, uuid and xml-escape dependencies) with a smaller engine written for this project.
- The application is distributed under GNU AGPL v3. Earlier releases incorporated AGPL-covered compatibility code, and the licence is kept unchanged for the whole project.
- The portable ZIP contains a GPL-covered FFmpeg executable. Anyone redistributing the ZIP is responsible for providing corresponding source access and all required notices in the manner required by the GPL.
- Node.js contains multiple third-party components; its complete upstream license file is included as `licenses/Node.js-22.16.0-LICENSE.txt`.

## Trademarks and online service

“Microsoft”, “Windows” and “Edge” are trademarks of Microsoft Corporation. This project is independent and is not affiliated with or endorsed by Microsoft. The online speech compatibility endpoint is a third-party-facing compatibility use of an online service, not a promise of permanent availability or commercial permission.

The unmodified eSpeak NG JavaScript runtime and voice data are supplied by [espeak-ng-emscripten](https://github.com/echogarden-project/espeak-ng-emscripten). Its build uses the [Echogarden eSpeak NG source fork](https://github.com/echogarden-project/espeak-ng/tree/fork). See `licenses/eSpeak-NG-GPL-3.0.txt`.

Windows portable builds include the official Python 3.13.11 embeddable runtime (PSF license) and edge-tts 7.4.2 (LGPL-3.0) with its dependencies. License texts are in runtime/edge-python/LICENSE.txt and the site-packages distribution metadata. Sources: https://www.python.org/downloads/release/python-31311/ and https://github.com/rany2/edge-tts .
