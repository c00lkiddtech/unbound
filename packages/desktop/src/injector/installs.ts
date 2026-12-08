import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseJsonObject } from '~/shared/json';

/** A Discord desktop release channel. */
export type DiscordChannel = 'stable' | 'ptb' | 'canary' | 'development';

/** A Discord app bundle found on this Mac. */
export type DiscordInstall = {
	channel: DiscordChannel;
	/** The `.app` bundle. */
	app: string;
	/** `Contents/Resources`, which holds `app.asar`. */
	resources: string;
	/** The name macOS shows for the running app, used to quit and relaunch it. */
	processName: string;
};

/** Whether Unbound is in a Discord install, as {@link injectionState} works it out. */
// `stale`: Discord updated over Unbound and left an old `_app.asar`. `broken`: the shim lost `_app.asar`.
export type InjectionState = 'clean' | 'injected' | 'stale' | 'broken';

export const CHANNELS: readonly DiscordChannel[] = ['stable', 'ptb', 'canary', 'development'];

const PROCESS_NAMES: Record<DiscordChannel, string> = {
	stable: 'Discord',
	ptb: 'Discord PTB',
	canary: 'Discord Canary',
	development: 'Discord Development',
};

/** The file that marks a shim folder as Unbound's. */
export const SHIM_MARKER = 'unbound-shim.json';

/**
 * @description Lists the folders macOS apps are installed in.
 * @param home The user's home folder.
 * @returns `/Applications` and `~/Applications`.
 */
export function defaultRoots(home: string): string[] {
	return ['/Applications', join(home, 'Applications')];
}

/**
 * @description Builds the install record for a Discord channel's bundle in a folder.
 * @param root The folder that holds the bundle.
 * @param channel The channel.
 * @returns The install's paths and process name.
 */
export function installAt(root: string, channel: DiscordChannel): DiscordInstall {
	const processName = PROCESS_NAMES[channel];
	const app = join(root, `${processName}.app`);

	return { channel, app, resources: join(app, 'Contents', 'Resources'), processName };
}

/**
 * @description Finds every Discord bundle with an `app.asar` in the given folders.
 * @param roots The folders to look in, earlier ones winning when a channel is in more than one.
 * @returns One install per channel found.
 */
export function findInstalls(roots: string[]): DiscordInstall[] {
	const found = new Map<DiscordChannel, DiscordInstall>();

	for (const root of roots) {
		for (const channel of CHANNELS) {
			if (found.has(channel)) {
				continue;
			}

			const install = installAt(root, channel);

			if (existsSync(join(install.resources, 'app.asar'))) {
				found.set(channel, install);
			}
		}
	}

	return [...found.values()];
}

/**
 * @description Says whether a path is Unbound's shim folder.
 * @param path The path to check, usually `Contents/Resources/app.asar`.
 * @returns Whether it is a folder holding Unbound's marker.
 */
export function isShim(path: string): boolean {
	try {
		return lstatSync(path).isDirectory() && existsSync(join(path, SHIM_MARKER));
	} catch {
		// A missing path is not a shim.
		return false;
	}
}

/**
 * @description Works out whether Unbound is in an install.
 * @param install The install to inspect.
 * @returns Its {@link InjectionState}.
 */
export function injectionState(install: DiscordInstall): InjectionState {
	const app = join(install.resources, 'app.asar');
	const original = join(install.resources, '_app.asar');

	if (isShim(app)) {
		return existsSync(original) ? 'injected' : 'broken';
	}

	return existsSync(original) ? 'stale' : 'clean';
}

/**
 * @description Reads the runtime folder an injected install loads, from its shim's marker.
 * @param install An injected install.
 * @returns The runtime folder, or `undefined` when the marker is missing or unreadable.
 */
export function injectedRuntime(install: DiscordInstall): string | undefined {
	try {
		const marker = parseJsonObject(
			readFileSync(join(install.resources, 'app.asar', SHIM_MARKER), 'utf8'),
			'The shim marker',
		);

		return typeof marker.runtime === 'string' ? marker.runtime : undefined;
	} catch {
		// No readable marker means no known runtime.
		return undefined;
	}
}
