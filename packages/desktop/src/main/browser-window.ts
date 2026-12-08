import type { BrowserWindowConstructorOptions, WebContents } from 'electron';
import * as electron from 'electron';

/** Called once for every window Unbound's preload was put into. */
export type InjectedWindowListener = (contents: WebContents, originalPreload: string) => void;

/**
 * @description Builds a `BrowserWindow` subclass that swaps Unbound's preload into Discord's windows. A window
 * counts as Discord's when it has both a preload and a title, which leaves the splash and helper windows alone.
 * Unbound's preload runs Discord's original one itself, after setting up the bridge.
 * @param preload The absolute path of Unbound's preload.
 * @param onInjected Told about each window that got Unbound's preload.
 * @returns The subclass, named `BrowserWindow` so Discord's checks still pass.
 */
export function createBrowserWindowClass(
	preload: string,
	onInjected: InjectedWindowListener,
): typeof electron.BrowserWindow {
	class BrowserWindow extends electron.BrowserWindow {
		constructor(options?: BrowserWindowConstructorOptions) {
			const preferences = options?.webPreferences;
			const original = preferences?.preload;

			if (!options?.title || !preferences || !original) {
				super(options);

				return;
			}

			// The preload needs Node's `require` to read the renderer bundle and run Discord's preload.
			preferences.preload = preload;
			preferences.sandbox = false;
			super(options);
			onInjected(this.webContents, original);
		}
	}

	// The minifier renames classes; Discord and Electron read the constructor's name.
	Object.defineProperty(BrowserWindow, 'name', { value: 'BrowserWindow', configurable: true });

	return BrowserWindow;
}

/** The `electron` exports Unbound replaces for Discord. */
export type ElectronOverrides = { BrowserWindow: typeof electron.BrowserWindow };

/**
 * @description Makes `require('electron')` return the given overrides for every module loaded from now on, by
 * replacing the exports Electron keeps in the module cache, so Discord gets the patched `BrowserWindow`.
 * @param overrides The exports to replace.
 * @returns Whether the cache held `electron`; when it did not, Discord gets the stock module.
 */
export function overrideElectronExports(overrides: ElectronOverrides): boolean {
	const cached = require.cache[require.resolve('electron')];

	if (!cached) {
		return false;
	}

	cached.exports = { ...electron, ...overrides };

	return true;
}
