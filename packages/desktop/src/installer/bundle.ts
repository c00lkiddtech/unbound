import {
	chmodSync,
	copyFileSync,
	cpSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { RUNTIME_FILES } from '~/injector/inject';

/** The installer app's name, as Finder and the Dock show it. */
export const APP_NAME = 'Unbound Installer';

/** The release asset: a zip that holds only the DMG. */
export const RELEASE_ZIP = 'Unbound-Desktop-macOS.zip';

/** The DMG inside {@link RELEASE_ZIP}. */
export const RELEASE_DMG = 'Unbound-Desktop-macOS.dmg';

/** The CPU architectures the injector is compiled for, with Bun's matching compile targets. */
export const ARCHITECTURES = { arm64: 'bun-darwin-arm64', x64: 'bun-darwin-x64' } as const;

export type Architecture = keyof typeof ARCHITECTURES;

export type AppSources = {
	/** Where to create `Unbound Installer.app`; replaced when it exists. */
	app: string;
	version: string;
	/** The compiled injector for each architecture. */
	injectors: Record<Architecture, string>;
	/** The built runtime: `main.js`, `preload.js` and `renderer.js`. */
	dist: string;
	/** The app's executable: the compiled installer window, or `launcher.sh` where it cannot be built. */
	launcher: string;
	/** A square PNG for the app icon. */
	icon: string;
};

const EXECUTABLE = 'unbound-installer';

/**
 * @description Wraps a PNG in an `.icns` file. A single 1024px `ic10` entry is enough: macOS scales it for
 * every size, so no image tools are needed.
 * @param png The PNG's bytes, ideally 1024 by 1024.
 * @returns The `.icns` file's bytes.
 */
export function createIcns(png: Buffer): Buffer {
	const entry = Buffer.alloc(8);

	entry.write('ic10', 0, 'ascii');
	entry.writeUInt32BE(8 + png.length, 4);

	const header = Buffer.alloc(8);

	header.write('icns', 0, 'ascii');
	header.writeUInt32BE(16 + png.length, 4);

	return Buffer.concat([header, entry, png]);
}

/**
 * @description Writes the installer app's `Info.plist`.
 * @param version The version shown in Finder, such as `0.1.0`.
 * @returns The plist's XML.
 * @throws When the version is not dotted numbers, which `CFBundleVersion` requires.
 */
export function infoPlist(version: string): string {
	if (!/^\d+(\.\d+){0,2}$/.test(version)) {
		throw new Error(`Version ${version} must be up to three dotted numbers`);
	}

	const entries: [string, string][] = [
		['CFBundleName', APP_NAME],
		['CFBundleDisplayName', APP_NAME],
		['CFBundleIdentifier', 'rip.unbound.desktop-installer'],
		['CFBundleExecutable', EXECUTABLE],
		['CFBundleIconFile', 'AppIcon'],
		['CFBundlePackageType', 'APPL'],
		['CFBundleShortVersionString', version],
		['CFBundleVersion', version],
		['LSMinimumSystemVersion', '11.0'],
		['LSApplicationCategoryType', 'public.app-category.utilities'],
	];

	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		'<dict>',
		...entries.map(([key, value]) => `\t<key>${key}</key><string>${value}</string>`),
		'\t<key>NSHighResolutionCapable</key><true/>',
		'</dict>',
		'</plist>',
		'',
	].join('\n');
}

/**
 * @description Lays out `Unbound Installer.app`: the installer window (or launcher) as its executable, an injector per architecture
 * beside it, the runtime under `Resources/dist` and the icon.
 * @param sources The files to put in the app and where to create it.
 * @returns The app's executable.
 */
export function assembleApp({ app, version, injectors, dist, launcher, icon }: AppSources): string {
	const contents = join(app, 'Contents');
	const executables = join(contents, 'MacOS');
	const resources = join(contents, 'Resources');

	rmSync(app, { recursive: true, force: true });
	mkdirSync(executables, { recursive: true });
	mkdirSync(join(resources, 'dist'), { recursive: true });

	writeFileSync(join(contents, 'Info.plist'), infoPlist(version));
	writeFileSync(join(resources, 'AppIcon.icns'), createIcns(readFileSync(icon)));

	const executable = join(executables, EXECUTABLE);

	copyFileSync(launcher, executable);
	chmodSync(executable, 0o755);

	for (const [architecture, injector] of Object.entries(injectors)) {
		const target = join(executables, `unbound-desktop-${architecture}`);

		copyFileSync(injector, target);
		chmodSync(target, 0o755);
	}

	for (const file of RUNTIME_FILES) {
		cpSync(join(dist, file), join(resources, 'dist', file));
	}

	return executable;
}
