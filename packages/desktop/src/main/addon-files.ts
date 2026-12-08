import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	watch,
	writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { addonFolder, type DataPaths, type DesktopAddonKind } from '~/shared/paths';
import type { AddonEntry, AddonListing, AddonProblem } from '~/shared/bridge';
import { parseManifest } from '~/shared/manifest';
import { messageOf } from '~/shared/message-of';

const MAX_SETTINGS_BYTES = 5 * 1024 * 1024;
const WATCH_DEBOUNCE_MS = 150;

function readAddon(root: string, folder: string): AddonEntry {
	const directory = join(root, folder);
	const manifest = parseManifest(readFileSync(join(directory, 'manifest.json'), 'utf8'));
	const main = resolve(directory, manifest.main);

	if (!main.startsWith(directory + sep)) {
		throw new Error(`main ${manifest.main} points outside the addon folder`);
	}

	return { folder, manifest, source: readFileSync(main, 'utf8') };
}

/**
 * @description Reads every addon in a folder: each subfolder (or link to one) with a `manifest.json`.
 * @param root The folder holding the addons, created when missing.
 * @returns The addons sorted by name, and the subfolders that failed to read.
 */
export function listAddons(root: string): AddonListing {
	mkdirSync(root, { recursive: true });

	const addons: AddonEntry[] = [];
	const problems: AddonProblem[] = [];

	for (const folder of readdirSync(root)) {
		if (folder.startsWith('.')) {
			continue;
		}

		try {
			if (!statSync(join(root, folder)).isDirectory()) {
				continue;
			}

			addons.push(readAddon(root, folder));
		} catch (error) {
			problems.push({ folder, error: messageOf(error) });
		}
	}

	addons.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));

	return { addons, problems };
}

/**
 * @description Reads the settings file.
 * @param path The settings file.
 * @returns Its text, or `null` when it does not exist yet.
 */
export function readSettingsFile(path: string): string | null {
	return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/**
 * @description Replaces the settings file through a temporary file, so a crash mid-write cannot truncate it.
 * @param path The settings file.
 * @param text The new contents, which must be JSON.
 * @throws When the text is not a string, too large or not JSON.
 */
// UNKNOWN: the text arrives over IPC from the page.
export function writeSettingsFile(path: string, text: unknown): void {
	if (typeof text !== 'string') {
		throw new Error('Settings must be text');
	}

	if (Buffer.byteLength(text) > MAX_SETTINGS_BYTES) {
		throw new Error('Settings are larger than 5 MB');
	}

	JSON.parse(text);

	const temporary = `${path}.tmp`;

	writeFileSync(temporary, text);
	renameSync(temporary, path);
}

/**
 * @description Watches the plugin and theme folders and reports which kind changed, debounced so a save that
 * writes several files reports once.
 * @param paths The data folder's layout.
 * @param onChange Called with the kind whose files changed.
 * @returns Stops watching.
 */
export function watchAddons(
	paths: DataPaths,
	onChange: (kind: DesktopAddonKind) => void,
): () => void {
	const kinds: DesktopAddonKind[] = ['plugin', 'theme'];
	const timers = new Map<DesktopAddonKind, ReturnType<typeof setTimeout>>();
	const watchers = kinds.map((kind) => {
		const folder = addonFolder(paths, kind);

		mkdirSync(folder, { recursive: true });

		return watch(folder, { recursive: true }, () => {
			clearTimeout(timers.get(kind));
			timers.set(
				kind,
				setTimeout(() => onChange(kind), WATCH_DEBOUNCE_MS),
			);
		});
	});

	return () => {
		for (const watcher of watchers) watcher.close();

		for (const timer of timers.values()) clearTimeout(timer);
	};
}
