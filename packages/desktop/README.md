# Unbound Desktop

Unbound for the Discord desktop app on macOS. It injects into Discord the way Vencord does, then gives addons a
webpack layer, a patcher and settings that mirror the mobile client's metro layer, `possess` patcher and buckets.

Mobile **themes** work unchanged: a theme's `bundle.json` semantic and raw colours become the CSS variables Discord's
desktop stylesheet reads (`BACKGROUND_BASE_LOW` → `--background-base-low`). Mobile **plugins** do not, because they draw
React Native components; the desktop runtime starts only plugins whose manifest lists `platforms.desktop`.

## Install

You need macOS 11 or later and Discord (Stable, PTB, Canary or Development), opened at least once. Current Discord
builds keep a small launcher in `/Applications` and the real app in `~/Library/Application Support/discord/app-<version>`;
Unbound injects the newest of those, and falls back to a full `Discord.app` in `/Applications` or `~/Applications` on
older builds. Remove Vencord, Equicord or another mod with its own installer first: Unbound will not inject over one.

### With the installer

1. Download `Unbound-Desktop-macOS.zip` from the repository's
   [Releases](https://github.com/c00lkiddtech/unbound-macos/releases) and open it to get `Unbound-Desktop-macOS.dmg`.
2. Open the DMG and run **Unbound Installer**. It is not notarized, so macOS blocks it the first time: open **System
   Settings → Privacy & Security** and click **Open Anyway**.
3. Pick your Discord in the list and click **Install**. The installer quits Discord, injects Unbound and reopens it.
   **Repair** puts Unbound back after a Discord update, **Uninstall** removes it, and **Browse…** picks a Discord
   that is somewhere else.
4. If macOS says it prevented the installer from modifying apps, turn on **Unbound Installer** under **System Settings →
   Privacy & Security → App Management** and run it again. If it says it was blocked from reading Discord's folder, turn
   it on under **Full Disk Access** instead.

Open Discord's settings: **Unbound** is at the top of the list. **Cmd+Shift+U** opens the same panel from anywhere.

### From source

You also need [Bun](https://bun.sh).

```bash
git clone https://github.com/c00lkiddtech/unbound-macos
cd unbound-macos
bun install
bun run desktop:inject
```

`desktop:inject` builds the runtime, quits Discord, injects and reopens it. The first time, macOS may block the change
to `Discord.app`: allow your terminal under **System Settings → Privacy & Security → App Management**, then run the
command again.

## Commands

Run them from `packages/desktop` with `bun src/injector/cli.ts <command>`:

| Command    | What it does                                                            |
| ---------- | ----------------------------------------------------------------------- |
| `inject`   | Injects Unbound, or updates an injected Discord with the current build. |
| `repair`   | Injects again after a Discord update replaced Unbound.                  |
| `uninject` | Restores stock Discord.                                                 |
| `status`   | Lists every Discord install and whether Unbound is in it.               |

Options: `--channel stable|ptb|canary|development|all`, `--apps <folder>` to look somewhere else, `--dist <folder>`
for another build and `--no-restart` to leave Discord closed.

Discord's own updater replaces the app bundle, which removes Unbound. `status` reports such an install as `stale`;
run `repair`.

## How it works

1. **Injector** (`src/injector`). Renames `Discord.app/Contents/Resources/app.asar` to `_app.asar` and puts a folder
   named `app.asar` in its place. The folder's `package.json` copies Discord's `name` and `productName`, so Discord
   keeps its user-data folder and you stay signed in. Its `index.js` loads the runtime, which is copied to
   `~/Library/Application Support/Unbound/desktop`, so the checkout can move.
2. **Main process** (`src/main`). Replaces Electron's `BrowserWindow` with a subclass that gives Discord's windows
   Unbound's preload, strips Content-Security-Policy headers so themes can load remote images and plugins can be
   evaluated, answers the preload's IPC and watches the addon folders. Then it points Electron at `_app.asar` and
   runs Discord.
3. **Preload** (`src/preload`). Exposes `window.UnboundNative` (settings, addon listings, the data folder), runs the
   renderer in the page's own world before Discord's scripts, then runs Discord's original preload.
4. **Renderer** (`src/renderer`). Traps `Function.prototype.m` to catch Discord's `__webpack_require__` as it starts,
   wraps every module factory, starts plugins once Flux loads and applies the selected theme.

## Data folder

`~/Library/Application Support/Unbound` (override with `UNBOUND_DATA_DIR`):

```
settings.json      buckets, including enabled plugins and the applied theme
plugins/<id>/      manifest.json and its main file
themes/<id>/       manifest.json and a bundle.json (mobile format) or a .css file
desktop/           the injected runtime
```

Saving a file in `plugins/` or `themes/` hot reloads it: a plugin whose source changed is stopped and started again.
To try a mobile theme, copy a folder such as `packages/themes/celestia` into `themes/`.

## Writing a plugin

A plugin's main file is a CommonJS script. `unbound` is in scope with the shared API plus a patcher, a settings
bucket and a logger of its own; patches made with `unbound.patcher` are removed when the plugin stops.

`manifest.json`:

```json
{
	"id": "you.hello",
	"name": "Hello",
	"description": "Says hello in your username.",
	"version": "1.0.0",
	"authors": [{ "name": "You" }],
	"main": "index.js",
	"platforms": { "desktop": {} }
}
```

`index.js`:

```js
module.exports = {
	start() {
		const UserStore = unbound.webpack.findStore('UserStore');

		unbound.patcher.after(
			UserStore,
			'getCurrentUser',
			(ctx) =>
				ctx.result && {
					...ctx.result,
					globalName: `👋 ${ctx.result.globalName ?? ctx.result.username}`,
				},
		);
	},
	stop() {},
};
```

The API (`window.unbound` in DevTools, Cmd+Option+I):

| Path                   | What it is                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `webpack`              | `find`, `findAll`, `findByProps`, `findByPrototypes`, `findByName`, `findStore`, `findByCode`, `waitFor`, `filters` |
| `common`               | Lazily found `React`, `ReactDOM`, `FluxDispatcher` and common stores                                                |
| `patcher`              | `create(caller)`, `before`, `after`, `instead` from `possess`                                                       |
| `storage.bucket(name)` | A persisted settings bucket                                                                                         |
| `plugins`, `themes`    | The managers: `list`, `enable`, `disable`, `toggle`, `apply`                                                        |
| `panel`                | `open`, `close`, `toggle` for the settings panel                                                                    |

## Developing

```bash
bun run --filter @unbound-app/desktop build    # dist/main.js, preload.js, renderer.js
bun test packages/desktop                      # injector, boot hand-over, webpack layer, managers, themes
bun run --filter @unbound-app/desktop typecheck
```

`bun scripts/build.ts --dev` keeps the bundles readable with inline source maps. After a rebuild, run `inject` again
to copy it into the runtime folder.

## Releasing the installer

Publishing a GitHub release runs [`desktop-release.yml`](../../.github/workflows/desktop-release.yml) on a macOS runner.
It tests this package, builds **Unbound Installer.app** (the launcher, an injector compiled for Apple Silicon and for
Intel, and the runtime), puts it in `Unbound-Desktop-macOS.dmg`, and attaches `Unbound-Desktop-macOS.zip`, which holds
only that DMG, to the release. To attach it to an existing release, run the workflow by hand with the release's tag.

The installer is only ever a release asset: `release/` is ignored by git. `bun run package` builds the same zip on a
Mac; `bun scripts/package-macos.ts --app-only` stops after the app, which works on any system.
