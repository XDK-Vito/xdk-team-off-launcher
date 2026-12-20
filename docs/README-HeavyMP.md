<p align="center"><img src="assets/heavymp-banner.svg" alt="HeavyMP" width="360"></p>

# HeavyMP Launcher

Built with HeavyMP - https://heavymp.com

See the [changelog](CHANGELOG.md) for the current development changes.

On a server allowing optional mods, **Play** lets you choose an ETS2 career when you have several. Open the same career in ETS2 to enable multiplayer with its optional mods. The server’s slots approve local and Workshop mods and determine their load order. A mod must be enabled in the chosen career and declare `mp_mod_optional: true` in `manifest.sii`.

The **HeavyMP launcher** for Euro Truck Simulator 2, as a standalone **Electron** application. It is open source, and it is **our** project:
the name and the logo are HeavyMP's. If you fork it, make it your own (name, logo, icon, `appId`, protocol in `electron-builder.config.cjs`
and `electron/config.mjs`).

**No API, no website, no account service.** The flow is:

1. **Sign in with Steam.** The launcher opens Steam in your browser; Steam returns to a local address that the launcher listens on for a few
   minutes, and the launcher has Steam confirm the answer. Your SteamID, name and avatar come from Steam.
2. **Choose the server you want to play on.** The list starts with **Demo HeavyMP** (`https://demo.heavymp.com`), which you can remove. You add the address of each server (Settings → Servers). The launcher reads its public
   discovery description (name, state, game version, players, map) from the [server](../scs-server) ("serveur type").
3. **Prepare the selected server.** HeavyMP checks the published revision. Select **Update** when files are missing and watch the progress below the button. Each server has its own catalog under `%APPDATA%/heavymp-launcher/content/servers`. Verified archives are stored by checksum in `content/objects` and reused across servers. The download does not install files in the game's `mod` folder.
4. **Play.** HeavyMP checks the current revision again, authenticates as a guest, and starts ETS2 through Steam. The launcher shows when the game bridge has confirmed the multiplayer session separately from the network connection.

HeavyMP reads the active Steam account’s ETS2 `-homedir` option and verifies the game process uses the same folder. The compatible bridge keeps `-pure` and `-noworkshop` enabled, verifies server content, and mounts it from the HeavyMP cache. Steam launch options stay as configured.

Open **Settings → Server storage** to choose a location for every server’s cache. The launcher copies and verifies existing downloads before switching locations. Each server has its own row and identifier, with **Open folder**, **View files**, and **Uninstall**. Update a server to restore removed archives. Archives used by other servers stay available to those servers.

If the cache folder is deleted, the launcher recreates it when its managed location is intact or uses the default local cache if the managed folder is gone. If the drive is disconnected, reconnect it to use your downloads again or choose another cache folder in Settings.

Enable automatic server file updates in **Settings → Server storage**. The launcher updates the selected server, verifies any new downloads, and removes superseded archives when no other server needs them.

If you host the HeavyMP server in Docker, add each instance’s public HTTPS origin under **Settings → Servers**, for example `https://mp.example.com`. Use the same origin you entered when creating or importing that instance in Server Manager. The Dockerfile and hosting guide are in the [HeavyMP server repository](../scs-server).

```
┌──────────────────────────── HeavyMP Launcher (Electron) ───────────────────────────┐
│  Interface (React + Vite, bundled)      Main process (Node)                         │
│  Sign in · Servers · Settings ─IPC─►    steam-login.mjs → Steam (browser)           │
│  window.launcher (preload bridge)       servers.mjs     → server discovery API      │
│                                         game.mjs · session.mjs → ETS2               │
│                                         network-process.mjs → network service       │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

The interface never makes a network request itself (Content-Security-Policy `connect-src 'none'`): it asks the main process.

## Repository layout

```
open-source/
  launcher/   this project
  scs-server/ the community server ("serveur type"): game relay, HVMP Server Manager, discovery API
```

The network client, the shared protocol and the discovery adapter are **not copied by hand**: `npm run sync` (run automatically by
`npm run dev` and `npm run build`) copies them from `../scs-server` into `payload/`. The server is the single source of truth, so launcher and
server always speak the same protocol.

## Requirements

- Windows 10/11, **Node.js 22+**, Euro Truck Simulator 2 on Steam
- To run the game part, the compiled **binaries** (not in the repository, see below)
- A server from `../scs-server` (or any server with the same discovery API) reachable over HTTPS

## Getting started

```bash
npm install
npm run binaries -- "C:\path\to\a\folder\with\native\build\and\runtime"   # once, see "Binaries"
npm run dev            # sync payload + Vite (hot reload) + Electron
```

No binaries or server yet? The interface alone runs in a browser with simulated data: `npx vite` then open `http://localhost:5173/?mock`.

### Binaries

The launcher bundles these build outputs and third-party runtimes from `payload/`:

| File | What |
|---|---|
| `payload/native/build/heavymp-telemetry.dll` | ETS2 plugin: telemetry, trucks, trailers |
| `payload/native/build/heavymp-ui.dll` | in-game menus, chat and player list |
| `payload/native/build/WebView2Loader.dll` | WebView2 loader used by the in-game interface |
| `payload/runtime/node.exe` | Node.js used by the network service ([nodejs.org](https://nodejs.org)) |

The plugin and the network protocol keep their file names: they are compiled into the DLLs and the server's wire format.
`npm run binaries -- "<folder>"` imports the four files from an existing build and adapts the known ETS2 1.62.3.3s release bridge for custom game folders and managed cache relocation. The adaptation is restricted to the supported bridge’s SHA-256.

### Build the installer

```bash
npm run package            # NSIS installer: release/HeavyMP-Setup-<version>.exe
npm run package:portable   # portable: release/HeavyMP-Launcher-Portable-<version>.exe
```

The installed Windows launcher shows its version in the title bar. Automatic updates are enabled by default and install verified updates after ETS2 closes. Manage this option or check manually under **Settings → Launcher**. Portable builds link to the same Releases page for manual updates.

The installer uses `FarboundStudios/launcher` as its default update feed. Set `HEAVYMP_RELEASE_REPOSITORY` to `owner/repository` when building for a fork. Publish the installer, `latest.yml`, and its blockmap together in a public GitHub release whose `v` tag matches `package.json`.

`npm run package` syncs the payload, builds the interface and verifies that the bundled ETS2 bridge supports custom game folders and relocated caches. Installers are unsigned unless you configure a
certificate for electron-builder.

## Data on your PC

Stored in `%APPDATA%\HeavyMP Launcher\`:

| File | Content |
|---|---|
| `identity.json` | your Steam identity (SteamID64, name, avatar). *Sign out* deletes it. |
| `settings.json` | up to 20 saved server addresses and names. Use HTTPS for public servers. Use each instance's HTTP port for servers on this PC. |
| `preferences.json` | the ETS2 folder you chose |

Joining needs an **HTTPS** server (a local HTTP server can be added and monitored, not joined).

## Project layout

```
electron/         main process: window, IPC, ETS2 detection, plugin install, game launch, network service
  steam-login.mjs   Steam OpenID through a local 127.0.0.1 address, confirmation, public profile
  servers.mjs       server list entries from the discovery API
  store.mjs         identity.json
  settings.mjs      settings.json (validated on read and write)
  config.mjs        heavymp:// links, trust rules, message scrubbing
src/              interface (React 19, Tailwind 4, Vite): sign-in, servers, settings
payload/          shipped next to the app (resources/payload)
  client/ · server/shared/ · launcher/server-discovery.mjs   synced from ../scs-server
  phone-public/ · launcher/network-worker.mjs · native/ · licenses/  launcher side
scripts/          sync-payload, dev server, binaries import, payload check
test/             unit tests (npm test)
```

## Development

```bash
npm run typecheck   # TypeScript (interface)
npm test            # unit tests (Steam sign-in, server discovery, settings, domain independence)
npm run build       # sync + Vite production build into dist/
```

The `heavymp://` link (used to join a server from a web page: `heavymp://server-connect/<id>`) is a global Windows setting. It is **not**
registered in development; set `LAUNCHER_REGISTER_PROTOCOL=1` to register your dev build. An installed build registers it, so only one launcher
should be installed.

## Security notes

- The page is sandboxed (`contextIsolation`, `sandbox`, no Node), has a strict Content-Security-Policy and can only call the preload bridge.
- Every IPC action checks that it comes from the bundled interface (or the Vite dev server) before running.
- The Steam return address listens on `127.0.0.1` only, for one sign-in, with a random `state`; anything else gets a 404.
- A test checks that no source file depends on a HeavyMP domain: the launcher talks only to Steam and to the servers you add.
- Report vulnerabilities privately to the maintainers rather than in a public issue.

## Third-party

Electron, React, Vite, Tailwind CSS, lucide-react, flag-icons, `@appica/ui-react` (MIT), `ws` (MIT), Fontsource fonts (OFL). The in-game interface
uses Microsoft WebView2; the native plugin uses the SCS Telemetry SDK and MinHook (see `payload/licenses/`).

## License

[HeavyMP Open License](LICENSE) © 2026 [HeavyMP.com](https://heavymp.com), a project of [Farbound Studios](https://farboundstudios.com): MIT, plus one condition. You may use, modify and redistribute the launcher
freely, but your project must say that it is **built with HeavyMP** (README, the About / credits screen, and release announcements):

> Built with HeavyMP - https://heavymp.com

See the license for the exact rules. Third-party components keep their own licenses (above).
