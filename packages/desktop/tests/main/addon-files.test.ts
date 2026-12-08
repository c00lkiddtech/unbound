import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listAddons, readSettingsFile, writeSettingsFile } from '~/main/addon-files';
import type { JsonObject } from '~/shared/json';

function addon(root: string, folder: string, manifest: JsonObject, files: Record<string, string>) {
	mkdirSync(join(root, folder), { recursive: true });
	writeFileSync(join(root, folder, 'manifest.json'), JSON.stringify(manifest));

	for (const [name, text] of Object.entries(files)) writeFileSync(join(root, folder, name), text);
}

const BASE = { description: 'd', version: '1.0.0', authors: [{ name: 'a' }], main: 'index.js' };

describe('listAddons', () => {
	test('reads addons, sorts by name and reports broken folders', () => {
		const root = mkdtempSync(join(tmpdir(), 'unbound-addons-'));

		addon(root, 'zeta', { ...BASE, id: 'z.zeta', name: 'Zeta' }, { 'index.js': 'z' });
		addon(root, 'alpha', { ...BASE, id: 'a.alpha', name: 'Alpha' }, { 'index.js': 'a' });
		addon(root, 'nomain', { ...BASE, id: 'n.nomain', name: 'No main' }, {});
		mkdirSync(join(root, '.git'));
		writeFileSync(join(root, 'stray.txt'), '');

		const { addons, problems } = listAddons(root);

		expect(addons.map((entry) => entry.manifest.name)).toEqual(['Alpha', 'Zeta']);
		expect(addons[0].source).toBe('a');
		expect(problems.map((problem) => problem.folder)).toEqual(['nomain']);
	});

	test('creates a missing folder', () => {
		const root = join(mkdtempSync(join(tmpdir(), 'unbound-addons-')), 'plugins');

		expect(listAddons(root)).toEqual({ addons: [], problems: [] });
	});
});

describe('settings file', () => {
	test('round-trips JSON and rejects anything else', () => {
		const path = join(mkdtempSync(join(tmpdir(), 'unbound-settings-')), 'settings.json');

		expect(readSettingsFile(path)).toBeNull();
		writeSettingsFile(path, '{"plugins":{}}');
		expect(readFileSync(path, 'utf8')).toBe('{"plugins":{}}');
		expect(() => writeSettingsFile(path, '{oops')).toThrow();
		expect(() => writeSettingsFile(path, 42)).toThrow('Settings must be text');
		expect(readSettingsFile(path)).toBe('{"plugins":{}}');
	});
});
