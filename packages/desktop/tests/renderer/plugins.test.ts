import { beforeEach, describe, expect, test } from 'bun:test';

import type { AddonEntry, AddonListing } from '~/shared/bridge';
import { bucket, loadSettings } from '~/renderer/settings';
import { createPluginManager } from '~/renderer/plugins';

function plugin(id: string, source: string, desktop = true): AddonEntry {
	return {
		folder: id,
		source,
		manifest: {
			id,
			name: id,
			description: '',
			version: '1.0.0',
			authors: [{ name: 'Test' }],
			main: 'index.js',
			platforms: desktop ? { desktop: {} } : { ios: {} },
		},
	};
}

type Log = string[];

function setup(entries: AddonEntry[]) {
	const log: Log = [];
	let listing: AddonListing = { addons: entries, problems: [] };
	const target = { greet: () => 'hello' };
	const manager = createPluginManager({
		list: async () => listing,
		shared: () => ({ log, target }),
	});

	return {
		manager,
		log,
		target,
		setListing: (next: AddonEntry[]) => (listing = { addons: next, problems: [] }),
	};
}

const LIFECYCLE = `
module.exports = {
	start() {
		unbound.log.push('start');
		unbound.patcher.after(unbound.target, 'greet', (ctx) => ctx.result + ' world');
	},
	stop() { unbound.log.push('stop'); },
};`;

beforeEach(async () => {
	await loadSettings(
		async () => null,
		async () => {},
	);
});

describe('plugin manager', () => {
	test('starts enabled plugins and unpatches them on stop', async () => {
		const { manager, log, target } = setup([plugin('a', LIFECYCLE)]);

		await manager.load();
		await manager.enable('a');

		expect(log).toEqual(['start']);
		expect(target.greet()).toBe('hello world');
		expect(bucket('plugins').get('enabled', {})).toEqual({ a: true });

		await manager.disable('a');

		expect(log).toEqual(['start', 'stop']);
		expect(target.greet()).toBe('hello');
		expect(manager.isEnabled('a')).toBe(false);
	});

	test('supports export default and factory exports', async () => {
		const { manager, log } = setup([
			plugin('esm', "module.exports.default = { start() { unbound.log.push('esm'); } };"),
			plugin(
				'factory',
				"module.exports = (api) => ({ start() { api.log.push('factory'); } });",
			),
		]);

		await manager.load();
		await manager.enable('esm');
		await manager.enable('factory');

		expect(log).toEqual(['esm', 'factory']);
	});

	test('records a failing start without throwing, and skips mobile plugins', async () => {
		const { manager } = setup([
			plugin('broken', "module.exports = { start() { throw new Error('boom'); } };"),
			plugin('mobile', 'module.exports = {};', false),
		]);

		await manager.load();
		await manager.enable('broken');
		await manager.enable('mobile');

		const records = Object.fromEntries(
			manager.list().map((record) => [record.manifest.id, record]),
		);

		expect(records.broken.running).toBe(false);
		expect(records.broken.failure).toBe('boom');
		expect(records.mobile.running).toBe(false);
		expect(records.mobile.failure).toContain('platforms.desktop');
	});

	test('restarts only plugins whose source changed on reload', async () => {
		const { manager, log, setListing } = setup([plugin('a', LIFECYCLE)]);

		await manager.load();
		await manager.enable('a');
		await manager.reload();

		expect(log).toEqual(['start']);

		setListing([plugin('a', `${LIFECYCLE}\n// edited`)]);
		await manager.reload();

		expect(log).toEqual(['start', 'stop', 'start']);
	});
});
