import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	installAt,
	supportBase,
	type DiscordChannel,
	type DiscordInstall,
} from '~/injector/installs';

type AsarIndexEntry = { size: number; offset: string };

/** A temporary Applications folder and the Discord install in it. */
export type FakeDiscord = { root: string; install: DiscordInstall };

/**
 * @description Builds an asar archive the way `@electron/asar` lays it out: a pickle holding the header pickle's
 * size, the header pickle with the JSON index, then the files back to back.
 * @param files The files, by name, at the archive's top level.
 * @returns The archive's bytes.
 */
export function buildAsar(files: Record<string, string>): Buffer {
	const index: Record<string, AsarIndexEntry> = {};
	const contents: Buffer[] = [];
	let offset = 0;

	for (const [name, text] of Object.entries(files)) {
		const data = Buffer.from(text);

		index[name] = { size: data.length, offset: String(offset) };
		contents.push(data);
		offset += data.length;
	}

	const json = Buffer.from(JSON.stringify({ files: index }));
	const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4);

	json.copy(padded);

	const header = Buffer.alloc(8 + padded.length);

	header.writeUInt32LE(4 + padded.length, 0);
	header.writeUInt32LE(json.length, 4);
	padded.copy(header, 8);

	const size = Buffer.alloc(8);

	size.writeUInt32LE(4, 0);
	size.writeUInt32LE(header.length, 4);

	return Buffer.concat([size, header, ...contents]);
}

export const DISCORD_PACKAGE = {
	name: 'discord',
	productName: 'Discord',
	version: '0.0.350',
	main: 'app_bootstrap/index.js',
	private: true,
};

/**
 * @description Creates a temporary Applications folder holding a stock Discord bundle.
 * @param channel The channel to create.
 * @param root The Applications folder to create it in; a new temporary folder by default.
 * @returns The folder and the install.
 */
export function createFakeDiscord(
	channel: DiscordChannel = 'stable',
	root = mkdtempSync(join(tmpdir(), 'unbound-apps-')),
): FakeDiscord {
	const install = installAt(root, channel);

	mkdirSync(install.resources, { recursive: true });
	writeFileSync(
		join(install.resources, 'app.asar'),
		buildAsar({
			'package.json': JSON.stringify(DISCORD_PACKAGE),
			'index.js': 'module.exports = 1;',
		}),
	);

	return { root, install };
}

/** A Discord laid out by its new launcher. */
export type LauncherDiscord = { launcher: string; installs: DiscordInstall[] };

const SUPPORT_FOLDERS: Record<DiscordChannel, string> = {
	stable: 'discord',
	ptb: 'discordptb',
	canary: 'discordcanary',
	development: 'discorddevelopment',
};

/**
 * @description Lays Discord out the way its new macOS launcher does: a launcher bundle without `app.asar` in
 * `~/Applications`, and the real app in `~/Library/Application Support/<channel folder>/app-<version>`.
 * @param home The fake home folder.
 * @param channel The channel to create.
 * @param versions The app versions to install; each gets its own stock bundle.
 * @returns The launcher bundle and the installs, in the order of `versions`.
 */
export function createLauncherDiscord(
	home: string,
	channel: DiscordChannel = 'stable',
	versions: string[] = ['1.0.9000'],
): LauncherDiscord {
	const launcher = installAt(join(home, 'Applications'), channel);

	mkdirSync(launcher.resources, { recursive: true });
	writeFileSync(
		join(launcher.resources, 'launcher.conf'),
		'channel = "stable"\nexecutable = "Discord"\n',
	);

	const installs = versions.map((version) => {
		const folder = join(supportBase(home), SUPPORT_FOLDERS[channel], `app-${version}`);

		mkdirSync(folder, { recursive: true });

		return { ...createFakeDiscord(channel, folder).install, opener: launcher.app };
	});

	return { launcher: launcher.app, installs };
}

/**
 * @description Creates a temporary `dist/` with stand-in runtime files.
 * @returns The folder.
 */
export function createFakeDist(): string {
	const dist = mkdtempSync(join(tmpdir(), 'unbound-dist-'));

	for (const file of ['main.js', 'preload.js', 'renderer.js']) {
		writeFileSync(join(dist, file), `// ${file}\n`);
	}

	return dist;
}
