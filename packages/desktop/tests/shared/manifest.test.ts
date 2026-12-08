import { describe, expect, test } from 'bun:test';

import { isSafeAddonId, isSafeAddonMain, parseManifest, supportsDesktop } from '~/shared/manifest';
import { dataPaths, resolveDataRoot } from '~/shared/paths';

const VALID = {
	id: 'benjii.celestia',
	name: 'Celestia',
	description: 'A theme.',
	version: '1.0.1',
	authors: [{ name: 'Benjii', id: '1' }],
	main: 'bundle.json',
};

describe('parseManifest', () => {
	test('accepts a mobile manifest', () => {
		expect(parseManifest(JSON.stringify(VALID))).toMatchObject(VALID);
	});

	test('rejects missing fields, unsafe ids and escaping mains', () => {
		expect(() => parseManifest(JSON.stringify({ ...VALID, name: '' }))).toThrow('missing name');
		expect(() => parseManifest(JSON.stringify({ ...VALID, id: '../evil' }))).toThrow(
			'not a safe addon id',
		);
		expect(() => parseManifest(JSON.stringify({ ...VALID, main: '../../x.js' }))).toThrow(
			'inside the addon folder',
		);
		expect(() => parseManifest(JSON.stringify({ ...VALID, authors: ['x'] }))).toThrow(
			'authors',
		);
		expect(() => parseManifest('[]')).toThrow('JSON object');
	});

	test('reads desktop support from platforms', () => {
		expect(supportsDesktop(parseManifest(JSON.stringify(VALID)))).toBe(false);
		expect(
			supportsDesktop(
				parseManifest(JSON.stringify({ ...VALID, platforms: { desktop: {} } })),
			),
		).toBe(true);
	});
});

describe('safety checks', () => {
	test('ids', () => {
		expect(isSafeAddonId('author.plugin-name_2')).toBe(true);
		expect(isSafeAddonId('.hidden')).toBe(false);
		expect(isSafeAddonId('a/b')).toBe(false);
	});

	test('mains', () => {
		expect(isSafeAddonMain('dist/index.js')).toBe(true);
		expect(isSafeAddonMain('/etc/passwd')).toBe(false);
		expect(isSafeAddonMain('C:\\x.js')).toBe(false);
		expect(isSafeAddonMain('a//b.js')).toBe(false);
	});
});

describe('resolveDataRoot', () => {
	test('uses Application Support on macOS and honours the override', () => {
		expect(resolveDataRoot('/Users/me', 'darwin')).toBe(
			'/Users/me/Library/Application Support/Unbound',
		);
		expect(resolveDataRoot('/home/me', 'linux')).toBe('/home/me/.config/unbound');
		expect(resolveDataRoot('/Users/me', 'darwin', { UNBOUND_DATA_DIR: '/tmp/ubd' })).toBe(
			'/tmp/ubd',
		);
		expect(dataPaths('/d').runtime).toBe('/d/desktop');
	});
});
