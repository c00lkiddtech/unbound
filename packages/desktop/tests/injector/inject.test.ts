import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	writeFileSync,
} from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findInstalls, injectedRuntime, injectionState } from '~/injector/installs';
import { inject, shimEntry, uninject } from '~/injector/inject';
import { readAsarFile } from '~/injector/asar';

import {
	buildAsar,
	createFakeDiscord,
	createFakeDist,
	DISCORD_PACKAGE,
} from '../helpers/fake-discord';

function runtimeFolder(): string {
	return join(mkdtempSync(join(tmpdir(), 'unbound-data-')), 'desktop');
}

describe('readAsarFile', () => {
	test('reads a file out of an archive', () => {
		const { install } = createFakeDiscord();
		const text = readAsarFile(join(install.resources, 'app.asar'), 'package.json').toString(
			'utf8',
		);

		expect(JSON.parse(text)).toEqual(DISCORD_PACKAGE);
	});

	test('throws for a missing file', () => {
		const { install } = createFakeDiscord();

		expect(() => readAsarFile(join(install.resources, 'app.asar'), 'nope.json')).toThrow(
			'is not a file in',
		);
	});
});

describe('findInstalls', () => {
	test('finds each channel once, preferring earlier folders', () => {
		const first = createFakeDiscord('canary');
		const second = createFakeDiscord('canary');
		const stable = createFakeDiscord('stable');
		const found = findInstalls([first.root, second.root, stable.root]);

		expect(found.map((install) => install.channel).sort()).toEqual(['canary', 'stable']);
		expect(found.find((install) => install.channel === 'canary')?.app).toBe(first.install.app);
	});
});

describe('inject', () => {
	test('swaps app.asar for a shim that boots the runtime', () => {
		const { install } = createFakeDiscord();
		const runtime = runtimeFolder();

		expect(injectionState(install)).toBe('clean');
		expect(inject(install, { dist: createFakeDist(), runtime })).toBe('injected');
		expect(injectionState(install)).toBe('injected');

		const shim = join(install.resources, 'app.asar');
		const shimPackage = JSON.parse(readFileSync(join(shim, 'package.json'), 'utf8'));

		expect(shimPackage).toEqual({
			name: 'discord',
			productName: 'Discord',
			version: '0.0.350',
			main: 'index.js',
		});
		expect(readFileSync(join(shim, 'index.js'), 'utf8')).toBe(shimEntry(runtime));
		expect(existsSync(join(runtime, 'renderer.js'))).toBe(true);
		expect(injectedRuntime(install)).toBe(runtime);
		expect(readAsarFile(join(install.resources, '_app.asar'), 'index.js').toString()).toBe(
			'module.exports = 1;',
		);
	});

	test('updates an injected install in place', () => {
		const { install } = createFakeDiscord();
		const runtime = runtimeFolder();
		const dist = createFakeDist();

		inject(install, { dist, runtime });
		writeFileSync(join(dist, 'renderer.js'), '// v2\n');

		expect(inject(install, { dist, runtime })).toBe('updated');
		expect(readFileSync(join(runtime, 'renderer.js'), 'utf8')).toBe('// v2\n');
	});

	test('repairs an install Discord updated over', () => {
		const { install } = createFakeDiscord();
		const runtime = runtimeFolder();
		const dist = createFakeDist();

		inject(install, { dist, runtime });
		// A Discord update replaces the shim with a fresh archive and leaves the old backup behind.
		const app = join(install.resources, 'app.asar');

		Bun.spawnSync(['rm', '-rf', app]);
		writeFileSync(
			app,
			buildAsar({
				'package.json': JSON.stringify({ ...DISCORD_PACKAGE, version: '0.0.351' }),
			}),
		);

		expect(injectionState(install)).toBe('stale');
		expect(inject(install, { dist, runtime })).toBe('repaired');
		expect(injectionState(install)).toBe('injected');
		expect(JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version).toBe('0.0.351');
	});

	test('links unpacked files beside the moved archive', () => {
		const { install } = createFakeDiscord();

		mkdirSync(join(install.resources, 'app.asar.unpacked'));
		inject(install, { dist: createFakeDist(), runtime: runtimeFolder() });

		const link = join(install.resources, '_app.asar.unpacked');

		expect(lstatSync(link).isSymbolicLink()).toBe(true);
		expect(readlinkSync(link)).toBe('app.asar.unpacked');

		uninject(install);
		expect(existsSync(link)).toBe(false);
	});

	test('refuses a build without the runtime files and leaves Discord alone', () => {
		const { install } = createFakeDiscord();
		const empty = mkdtempSync(join(tmpdir(), 'unbound-empty-'));

		expect(() => inject(install, { dist: empty, runtime: runtimeFolder() })).toThrow(
			'missing main.js',
		);
		expect(injectionState(install)).toBe('clean');
	});
});

describe('uninject', () => {
	test('restores the original archive', () => {
		const { install } = createFakeDiscord();

		inject(install, { dist: createFakeDist(), runtime: runtimeFolder() });

		expect(uninject(install)).toBe('uninjected');
		expect(injectionState(install)).toBe('clean');
		expect(lstatSync(join(install.resources, 'app.asar')).isFile()).toBe(true);
		expect(uninject(install)).toBe('not-injected');
	});
});
