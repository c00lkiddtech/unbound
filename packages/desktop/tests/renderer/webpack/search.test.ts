import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import {
	adoptFromChunks,
	adoptRequire,
	factorySource,
	getRequire,
	installCapture,
	resetRegistry,
	type ModuleFactory,
	type WebpackRequire,
} from '~/renderer/webpack/registry';
import {
	find,
	findAll,
	findByCode,
	findByName,
	findByProps,
	findByPrototypes,
	findStore,
	resetSearchCache,
	waitFor,
} from '~/renderer/webpack/search';
import { all, byProps } from '~/renderer/webpack/filters';

import { createFakeWebpack } from '../../helpers/fake-webpack';

class FakeStore {
	getName() {
		return 'UserStore';
	}

	getCurrentUser() {
		return { id: '1' };
	}
}

const FACTORIES: Record<string, ModuleFactory> = {
	1: (module) => {
		module.exports = { useState() {}, createElement() {}, Fragment: Symbol('fragment') };
	},
	2: (module) => {
		// Minified export names, as Discord's ESM modules have.
		module.exports = { Z: new FakeStore() };
	},
	3: (module) => {
		function Button() {}
		Button.displayName = 'Button';
		module.exports = { ZP: Button, memo: { type: { displayName: 'MemoCard' } } };
	},
	4: (module) => {
		class Dispatcher {
			dispatch() {}
		}
		module.exports = { Dispatcher, marker: 'SECRET_SNIPPET' };
	},
	5: (module) => {
		// Answers every property, which must not match byProps.
		module.exports = new Proxy({}, { get: () => () => {} });
	},
};

function loadAll(require: WebpackRequire): void {
	for (const id of Object.keys(FACTORIES)) require(id);
}

beforeEach(() => {
	resetRegistry();
	resetSearchCache();
});

describe('adoptRequire and finders', () => {
	test('finds modules by props, prototype, name, store and code', () => {
		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);
		loadAll(require);

		expect(findByProps('useState', 'createElement')).toBe(require('1') as object);
		expect(findStore('UserStore')).toBeInstanceOf(FakeStore);
		expect(findByName('Button')?.displayName).toBe('Button');
		expect(findByName('MemoCard')).toBeDefined();
		expect(findByPrototypes('dispatch')?.name).toBe('Dispatcher');
		expect(findByCode('SECRET_SNIPPET')).toBe(require('4') as object);
		expect(findByProps('totallyMissing')).toBeUndefined();
	});

	test('skips exports that answer every property', () => {
		const { require } = createFakeWebpack({ 5: FACTORIES[5] });

		require.m = adoptRequire(require);
		require('5');

		expect(findByProps('anything')).toBeUndefined();
	});

	test('keeps factory sources for byCode', () => {
		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);

		expect(factorySource('4')).toContain('SECRET_SNIPPET');
		expect(String(require.m['4'])).toContain('SECRET_SNIPPET');
	});

	test('wraps factories from chunks loaded later and resolves waiters', async () => {
		const { require, loadChunk } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);

		const pending = waitFor(byProps('lateExport'));

		loadChunk({
			9: (module) => {
				module.exports = { lateExport: 42 };
			},
		});
		require('9');

		expect(await pending).toEqual({ lateExport: 42 });
	});

	test('waitFor rejects when aborted', async () => {
		const { require } = createFakeWebpack({ ...FACTORIES });
		const controller = new AbortController();

		require.m = adoptRequire(require);

		const pending = waitFor(byProps('never'), { signal: controller.signal });

		controller.abort(new Error('stopped'));

		expect(pending).rejects.toThrow('stopped');
	});

	test('findAll and combined filters', () => {
		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);
		loadAll(require);

		expect(findAll(byProps('getName'))).toHaveLength(1);
		expect(find(all(byProps('useState'), byProps('Fragment')))).toBe(require('1') as object);
	});
});

describe('installCapture', () => {
	let uninstall: (() => void) | undefined;

	afterEach(() => uninstall?.());

	test('adopts a runtime as it assigns m', () => {
		uninstall = installCapture(() => true);

		const { require } = createFakeWebpack({ ...FACTORIES });

		expect(getRequire()).toBe(require);
		loadAll(require);
		expect(findStore('UserStore')).toBeInstanceOf(FakeStore);
	});

	test('ignores functions that are not runtimes', () => {
		uninstall = installCapture(() => false);

		const plain: WebpackRequire = Object.assign(() => undefined, { m: undefined });

		plain.m = {};

		expect(getRequire()).toBeUndefined();
		expect(plain.m).toEqual({});
	});
});

describe('adoptFromChunks', () => {
	test('gets the runtime from a pushed chunk and reads its cache', () => {
		const { require } = createFakeWebpack({ ...FACTORIES });

		loadAll(require);

		const chunks: unknown[] = [];

		chunks.push = function (chunk: [unknown[], object, (runtime: WebpackRequire) => void]) {
			chunk[2](require);

			return Array.prototype.push.call(this, chunk);
		};

		expect(adoptFromChunks(chunks)).toBe(true);
		expect(chunks).toHaveLength(0);
		expect(findStore('UserStore')).toBeInstanceOf(FakeStore);
	});
});
