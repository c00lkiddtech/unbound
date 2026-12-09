import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { injectionState, SHIM_MARKER, type DiscordInstall } from '~/injector/installs';
import { parseJsonObject, type JsonObject } from '~/shared/json';
import { readAsarFile } from '~/injector/asar';

/** What {@link inject} did. */
export type InjectResult = 'injected' | 'updated' | 'repaired';

/** What {@link uninject} did. */
export type UninjectResult = 'uninjected' | 'cleaned' | 'not-injected';

export type InjectOptions = {
	/** The built `dist/` folder holding `main.js`, `preload.js` and `renderer.js`. */
	dist: string;
	/** Where to copy `dist/` so the injected Discord does not depend on the checkout. */
	runtime: string;
};

/** The files a build must contain before it can be injected. */
export const RUNTIME_FILES = ['main.js', 'preload.js', 'renderer.js'] as const;

// The package.json fields Electron reads before Unbound hands over to Discord: `name` and `productName`
// choose the user-data folder, so copying them keeps the user signed in.
const KEPT_PACKAGE_FIELDS = ['name', 'productName', 'version'] as const;

type Paths = { app: string; original: string; unpacked: string; originalUnpacked: string };

function pathsOf(install: DiscordInstall): Paths {
	return {
		app: join(install.resources, 'app.asar'),
		original: join(install.resources, '_app.asar'),
		unpacked: join(install.resources, 'app.asar.unpacked'),
		originalUnpacked: join(install.resources, '_app.asar.unpacked'),
	};
}

function isSymlink(path: string): boolean {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		// A missing path is not a link.
		return false;
	}
}

/**
 * @description Builds the shim's `package.json` from Discord's own.
 * @param discordPackage Discord's `package.json`, parsed.
 * @returns The shim's `package.json` text.
 */
export function shimPackage(discordPackage: JsonObject): string {
	const kept: JsonObject = {};

	for (const field of KEPT_PACKAGE_FIELDS) {
		if (discordPackage[field] !== undefined) {
			kept[field] = discordPackage[field];
		}
	}

	return `${JSON.stringify({ ...kept, main: 'index.js' }, null, '\t')}\n`;
}

/**
 * @description Builds the shim's entry, which boots Unbound's patcher from the runtime folder.
 * @param runtime The runtime folder.
 * @returns The text of `index.js`.
 */
export function shimEntry(runtime: string): string {
	return [
		"// Written by Unbound's desktop injector. Run `unbound-desktop uninject` to restore Discord.",
		`require(${JSON.stringify(join(runtime, 'main.js'))}).boot(__dirname);`,
		'',
	].join('\n');
}

function foreignMessage(install: DiscordInstall): string {
	return `${install.processName} is already patched by another mod, such as Vencord or Equicord. Uninstall it with that mod's own installer, then run Unbound again.`;
}

function readDiscordPackage(archive: string): JsonObject {
	return parseJsonObject(
		readAsarFile(archive, 'package.json').toString('utf8'),
		`Discord's package.json in ${archive}`,
	);
}

function writeShim(install: DiscordInstall, runtime: string, packageText: string): void {
	const { app } = pathsOf(install);

	mkdirSync(app, { recursive: true });
	writeFileSync(join(app, 'package.json'), packageText);
	writeFileSync(join(app, 'index.js'), shimEntry(runtime));
	writeFileSync(
		join(app, SHIM_MARKER),
		`${JSON.stringify({ runtime, channel: install.channel }, null, '\t')}\n`,
	);
}

function copyRuntime({ dist, runtime }: InjectOptions): void {
	const missing = RUNTIME_FILES.filter((file) => !existsSync(join(dist, file)));

	if (missing.length) {
		throw new Error(
			`The build in ${dist} is missing ${missing.join(', ')}; run \`bun run --filter @unbound-app/desktop build\` first`,
		);
	}

	mkdirSync(runtime, { recursive: true });
	cpSync(dist, runtime, { recursive: true, force: true });
}

// Electron looks for unpacked files beside the archive's own name, so `_app.asar` needs `_app.asar.unpacked`.
function linkUnpacked(paths: Paths): void {
	if (existsSync(paths.unpacked) && !existsSync(paths.originalUnpacked)) {
		symlinkSync('app.asar.unpacked', paths.originalUnpacked);
	}
}

function unlinkUnpacked(paths: Paths): void {
	if (isSymlink(paths.originalUnpacked)) {
		rmSync(paths.originalUnpacked);
	}
}

/**
 * @description Injects Unbound into a Discord install, or refreshes an injected one: copies the build to
 * the runtime folder, moves Discord's `app.asar` to `_app.asar` and puts a shim folder in its place.
 * @param install The install to inject.
 * @param options Where the build is and where to copy it.
 * @returns Whether the install was injected fresh, updated in place or repaired after a Discord update.
 * @throws When Discord's archive is missing or a file cannot be moved; a failed move is rolled back.
 */
export function inject(install: DiscordInstall, options: InjectOptions): InjectResult {
	const paths = pathsOf(install);
	const state = injectionState(install);

	if (state === 'broken') {
		throw new Error(
			`${install.app} has Unbound's shim but no _app.asar; reinstall Discord, then inject again`,
		);
	}

	if (state === 'foreign') {
		throw new Error(foreignMessage(install));
	}

	copyRuntime(options);

	if (state === 'injected') {
		writeShim(install, options.runtime, shimPackage(readDiscordPackage(paths.original)));

		return 'updated';
	}

	if (state === 'stale') {
		unlinkUnpacked(paths);
		rmSync(paths.original, { recursive: true, force: true });
	}

	const packageText = shimPackage(readDiscordPackage(paths.app));

	renameSync(paths.app, paths.original);

	try {
		writeShim(install, options.runtime, packageText);
		linkUnpacked(paths);
	} catch (error) {
		rmSync(paths.app, { recursive: true, force: true });
		renameSync(paths.original, paths.app);
		unlinkUnpacked(paths);
		throw error;
	}

	return state === 'stale' ? 'repaired' : 'injected';
}

/**
 * @description Removes Unbound from a Discord install, putting Discord's `app.asar` back.
 * @param install The install to restore.
 * @returns Whether Unbound was removed, only a leftover backup was cleaned or nothing was there.
 * @throws When the shim is present but Discord's archive is gone.
 */
export function uninject(install: DiscordInstall): UninjectResult {
	const paths = pathsOf(install);
	const state = injectionState(install);

	if (state === 'clean') {
		return 'not-injected';
	}

	if (state === 'broken') {
		throw new Error(`${install.app} has Unbound's shim but no _app.asar; reinstall Discord`);
	}

	if (state === 'foreign') {
		throw new Error(foreignMessage(install));
	}

	unlinkUnpacked(paths);

	if (state === 'stale') {
		rmSync(paths.original, { recursive: true, force: true });

		return 'cleaned';
	}

	rmSync(paths.app, { recursive: true, force: true });
	renameSync(paths.original, paths.app);

	return 'uninjected';
}
