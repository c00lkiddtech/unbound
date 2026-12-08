import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assembleApp, createIcns, infoPlist } from '~/installer/bundle';

import { createFakeDist } from '../helpers/fake-discord';

const PACKAGE = join(import.meta.dir, '..', '..');

describe('createIcns', () => {
	test('wraps a PNG in a single ic10 entry with big-endian lengths', () => {
		const png = Buffer.from('fake png bytes');
		const icns = createIcns(png);

		expect(icns.toString('ascii', 0, 4)).toBe('icns');
		expect(icns.readUInt32BE(4)).toBe(icns.length);
		expect(icns.toString('ascii', 8, 12)).toBe('ic10');
		expect(icns.readUInt32BE(12)).toBe(8 + png.length);
		expect(icns.subarray(16).equals(png)).toBe(true);
	});
});

describe('infoPlist', () => {
	test('names the launcher as the executable and carries the version', () => {
		const plist = infoPlist('1.2.3');

		expect(plist).toContain('<key>CFBundleExecutable</key><string>unbound-installer</string>');
		expect(plist).toContain('<key>CFBundleShortVersionString</key><string>1.2.3</string>');
		expect(plist).toContain('<key>CFBundleIconFile</key><string>AppIcon</string>');
	});

	test('rejects versions macOS cannot use', () => {
		expect(() => infoPlist('1.0.0-beta')).toThrow('dotted numbers');
	});
});

describe('assembleApp', () => {
	test('lays out the launcher, both injectors, the runtime and the icon', () => {
		const work = mkdtempSync(join(tmpdir(), 'unbound-app-'));
		const app = join(work, 'Unbound Installer.app');

		writeFileSync(join(work, 'arm64'), 'arm');
		writeFileSync(join(work, 'x64'), 'intel');

		const executable = assembleApp({
			app,
			version: '0.1.0',
			injectors: { arm64: join(work, 'arm64'), x64: join(work, 'x64') },
			dist: createFakeDist(),
			launcher: join(PACKAGE, 'src', 'installer', 'launcher.sh'),
			icon: join(PACKAGE, '..', '..', 'assets', 'logo.png'),
		});
		const contents = join(app, 'Contents');

		expect(executable).toBe(join(contents, 'MacOS', 'unbound-installer'));
		expect(statSync(executable).mode & 0o111).toBeGreaterThan(0);
		expect(readFileSync(join(contents, 'MacOS', 'unbound-desktop-arm64'), 'utf8')).toBe('arm');
		expect(readFileSync(join(contents, 'MacOS', 'unbound-desktop-x64'), 'utf8')).toBe('intel');
		expect(existsSync(join(contents, 'Resources', 'dist', 'renderer.js'))).toBe(true);
		expect(
			readFileSync(join(contents, 'Resources', 'AppIcon.icns')).toString('ascii', 0, 4),
		).toBe('icns');
		expect(existsSync(join(contents, 'Info.plist'))).toBe(true);
	});
});
