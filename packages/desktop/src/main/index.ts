import { createLogger } from '@unbound-app/logger';
import type { WebContents } from 'electron';
import { readFileSync } from 'node:fs';
import * as electron from 'electron';
import { join } from 'node:path';

import { createBrowserWindowClass, overrideElectronExports } from '~/main/browser-window';
import { dataPaths, resolveDataRoot } from '~/shared/paths';
import { runtimeDir } from '~/shared/runtime-dir';
import { watchAddons } from '~/main/addon-files';
import { installCspStripper } from '~/main/csp';
import { IPC } from '~/shared/ipc-channels';
import { registerIpc } from '~/main/ipc';

const logger = createLogger('Desktop', 'Main');

function readDiscordMain(asar: string): string {
	// UNKNOWN: Discord's own package.json, read through Electron's asar support.
	const discordPackage: unknown = JSON.parse(readFileSync(join(asar, 'package.json'), 'utf8'));
	const main: unknown =
		typeof discordPackage === 'object' && discordPackage !== null
			? Reflect.get(discordPackage, 'main')
			: undefined;

	return join(asar, typeof main === 'string' ? main : 'index.js');
}

/**
 * @description Starts Unbound in Discord's main process, then hands over to Discord. Called by the shim the
 * injector writes to `Contents/Resources/app.asar/index.js`.
 * @param shimDir The shim folder; Discord's archive is `_app.asar` beside it.
 */
export function boot(shimDir: string): void {
	const asar = join(shimDir, '..', '_app.asar');
	const entry = readDiscordMain(asar);
	const paths = dataPaths(
		resolveDataRoot(electron.app.getPath('home'), process.platform, process.env),
	);
	const originalPreloads = new Map<number, string>();
	const windows = new Set<WebContents>();

	const BrowserWindow = createBrowserWindowClass(
		join(runtimeDir(), 'preload.js'),
		(contents, preload) => {
			originalPreloads.set(contents.id, preload);
			windows.add(contents);
			contents.once('destroyed', () => {
				originalPreloads.delete(contents.id);
				windows.delete(contents);
			});
		},
	);

	if (!overrideElectronExports({ BrowserWindow })) {
		logger.error(
			"Electron's module cache has no `electron`, so Discord's windows will not get Unbound.",
		);
	}

	registerIpc(paths, originalPreloads);

	try {
		watchAddons(paths, (kind) => {
			for (const contents of windows) {
				if (!contents.isDestroyed()) {
					contents.send(IPC.addonsChanged, kind);
				}
			}
		});
	} catch (error) {
		logger.error('Failed to watch the addon folders, so hot reloading is off:', error);
	}

	// Registered before Discord's code runs, so this listener is the first `ready` handler.
	electron.app.once('ready', () =>
		installCspStripper(electron.session.defaultSession.webRequest),
	);

	// `setAppPath` is internal to Electron; pointing it at Discord's archive keeps Discord's resource lookups working.
	const setAppPath: unknown = Reflect.get(electron.app, 'setAppPath');

	if (typeof setAppPath === 'function') {
		setAppPath.call(electron.app, asar);
	}

	if (require.main) {
		require.main.filename = entry;
	}

	logger.info(`Booting Discord from ${entry}, data in ${paths.root}`);
	require(entry);
}
