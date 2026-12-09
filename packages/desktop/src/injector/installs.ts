import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { parseJsonObject } from '~/shared/json';
import { readAsarFile } from '~/injector/asar';

/** A Discord desktop release channel. */
export type DiscordChannel = 'stable' | 'ptb' | 'canary' | 'development';

/** A Discord app bundle found on this Mac. */
export type DiscordInstall = {
	channel: DiscordChannel;
	/** The `.app` bundle that holds Discord's code and gets injected. */
	app: string;
	/** `Contents/Resources`, which holds `app.asar`. */
	resources: string;
	/** The name macOS shows for the running app, used to quit and relaunch it. */
	processName: string;
	/** The app to open after injecting: Discord's launcher when it has one, else {@link app}. */
	opener: string;
};

/** The installs found and the Discord folders macOS refused to let this program read. */
export type ScanResult = { installs: DiscordInstall[]; denied: string[] };

/** Whether Unbound is in a Discord install, as {@link injectionState} works it out. */
// `stale`: Discord updated over Unbound and left an old `_app.asar`. `broken`: the shim lost `_app.asar`.
// `foreign`: another mod, such as Vencord or Equicord, replaced `app.asar` with its own loader.
export type InjectionState = 'clean' | 'injected' | 'stale' | 'broken' | 'foreign';

export const CHANNELS: readonly DiscordChannel[] = ['stable', 'ptb', 'canary', 'development'];

const PROCESS_NAMES: Record<DiscordChannel, string> = {
	stable: 'Discord',
	ptb: 'Discord PTB',
	canary: 'Discord Canary',
	development: 'Discord Development',
};

// Where Discord's launcher keeps each channel's app, under ~/Library/Application Support.
const SUPPORT_FOLDERS: Record<DiscordChannel, string> = {
	stable: 'discord',
	ptb: 'discordptb',
	canary: 'discordcanary',
	development: 'discorddevelopment',
};

// Vencord and Equicord loaders are a few hundred bytes; Discord's own archive is far larger.
const MAX_LOADER_BYTES = 64 * 1024;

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
 * @description Names the folder Discord's launcher installs its apps under.
 * @param home The user's home folder.
 * @returns `~/Library/Application Support`.
 */
export function supportBase(home: string): string {
	return join(home, 'Library', 'Application Support');
}

/**
 * @description Builds the install record for a Discord channel's bundle in a folder.
 * @param root The folder that holds the bundle.
 * @param channel The channel.
 * @param opener The app to open after injecting; the bundle itself by default.
 * @returns The install's paths and process name.
 */
export function installAt(root: string, channel: DiscordChannel, opener?: string): DiscordInstall {
	const processName = PROCESS_NAMES[channel];
	const app = join(root, `${processName}.app`);

	return {
		channel,
		app,
		resources: join(app, 'Contents', 'Resources'),
		processName,
		opener: opener ?? app,
	};
}

/**
 * @description Reads the version in a launcher app folder's name, such as `app-1.0.9213`.
 * @param name The folder's name.
 * @returns The version's numbers, or `undefined` when the name is not an app folder.
 */
export function parseAppVersion(name: string): number[] | undefined {
	if (!/^app-\d+(\.\d+)*$/.test(name)) {
		return undefined;
	}

	return name.slice(4).split('.').map(Number);
}

/**
 * @description Orders two versions.
 * @param a One version.
 * @param b The other.
 * @returns A negative number when `a` is older, positive when newer, 0 when equal.
 */
export function compareVersions(a: number[], b: number[]): number {
	for (let index = 0; index < Math.max(a.length, b.length); index++) {
		const difference = (a[index] ?? 0) - (b[index] ?? 0);

		if (difference !== 0) {
			return difference;
		}
	}

	return 0;
}

/**
 * @description Says whether a failed read means macOS refused access, as it does for other apps' data without
 * Full Disk Access.
 * @param cause What the read threw.
 * @returns Whether access was refused.
 */
export function isAccessDenied(cause: unknown): boolean {
	const code = cause instanceof Error ? Reflect.get(cause, 'code') : undefined;

	return code === 'EPERM' || code === 'EACCES';
}

function hasArchive(install: DiscordInstall): boolean {
	return (
		existsSync(join(install.resources, 'app.asar')) ||
		existsSync(join(install.resources, '_app.asar'))
	);
}

// Discord's launcher installs each version as `<support>/<channel folder>/app-<version>/<Name>.app`.
function findLauncherInstall(
	base: string,
	channel: DiscordChannel,
	opener: string | undefined,
	denied: string[],
): DiscordInstall | undefined {
	const folder = join(base, SUPPORT_FOLDERS[channel]);
	let names: string[];

	try {
		names = readdirSync(folder);
	} catch (cause) {
		if (isAccessDenied(cause)) {
			denied.push(folder);
		}

		return undefined;
	}

	const versions = names
		.map((name) => ({ name, version: parseAppVersion(name) }))
		.filter(
			(entry): entry is { name: string; version: number[] } => entry.version !== undefined,
		)
		.sort((a, b) => compareVersions(b.version, a.version));

	for (const { name } of versions) {
		const install = installAt(join(folder, name), channel, opener);

		if (hasArchive(install)) {
			return install;
		}
	}

	return undefined;
}

/**
 * @description Finds each channel's Discord: the newest version Discord's launcher installed under
 * `~/Library/Application Support`, else a bundle with its code inside, the layout older Discord builds use.
 * @param roots The app folders to look in, earlier ones winning when a channel is in more than one.
 * @param base The folder holding Discord's launcher installs, if any.
 * @returns One install per channel found, and the launcher folders macOS refused to let this program read.
 */
export function scanInstalls(roots: string[], base?: string): ScanResult {
	const installs: DiscordInstall[] = [];
	const denied: string[] = [];

	for (const channel of CHANNELS) {
		const bundles = roots.map((root) => installAt(root, channel));
		const launcher = bundles.find((bundle) => existsSync(bundle.app))?.app;
		const fromLauncher =
			base === undefined ? undefined : findLauncherInstall(base, channel, launcher, denied);
		const found = fromLauncher ?? bundles.find(hasArchive);

		if (found) {
			installs.push(found);
		}
	}

	return { installs, denied };
}

/**
 * @description Finds each channel's Discord, as {@link scanInstalls} does, without the refused folders.
 * @param roots The app folders to look in.
 * @param base The folder holding Discord's launcher installs, if any.
 * @returns One install per channel found.
 */
export function findInstalls(roots: string[], base?: string): DiscordInstall[] {
	return scanInstalls(roots, base).installs;
}

/**
 * @description Builds the install record for one Discord bundle the person picked, such as a copy outside the usual
 * folders. The channel comes from the bundle's name, `Discord Canary.app` for example, and is stable otherwise.
 * @param app The `.app` bundle.
 * @param roots The app folders to look in for Discord's launcher, when the bundle is one the launcher installed.
 * @returns The install.
 * @throws When the bundle holds no `app.asar`, so it is not a Discord app.
 */
export function installFromApp(app: string, roots: string[]): DiscordInstall {
	const name = basename(app).replace(/\.app$/, '');
	const channel = CHANNELS.find((candidate) => PROCESS_NAMES[candidate] === name) ?? 'stable';
	const fromLauncher = parseAppVersion(basename(dirname(app))) !== undefined;
	const launcher = fromLauncher
		? roots.map((root) => installAt(root, channel).app).find((bundle) => existsSync(bundle))
		: undefined;
	const install: DiscordInstall = {
		channel,
		app,
		resources: join(app, 'Contents', 'Resources'),
		processName: PROCESS_NAMES[channel],
		opener: launcher ?? app,
	};

	if (!hasArchive(install)) {
		throw new Error(`${app} is not a Discord app: it has no Contents/Resources/app.asar`);
	}

	return install;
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
 * @description Says whether an `app.asar` is another mod's loader: a tiny archive whose `index.js` only requires
 * the mod, which is how Vencord and Equicord patch Discord.
 * @param path The `app.asar` to check.
 * @returns Whether it is another mod's loader.
 */
export function isForeignLoader(path: string): boolean {
	try {
		const stats = lstatSync(path);

		if (!stats.isFile() || stats.size > MAX_LOADER_BYTES) {
			return false;
		}

		return /^\s*require\(/.test(readAsarFile(path, 'index.js').toString('utf8'));
	} catch {
		// An archive without a readable index.js is not a loader.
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

	if (isForeignLoader(app)) {
		return 'foreign';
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
