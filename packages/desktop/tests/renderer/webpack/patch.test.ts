import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import {
	addCodePatch,
	adoptRequire,
	codePatchCount,
	factorySource,
	resetRegistry,
	type ModuleFactory,
} from '~/renderer/webpack/registry';

import { createFakeWebpack } from '../../helpers/fake-webpack';

type Builder = { buildLayout(): string[] };
type SettingsExports = { sidebar: (builder: Builder) => string[] };
type ValueExports = { value: string };
type Module<T> = { exports: T };

// Written as Discord ships factories: they only use their parameters and globals, so a recompiled copy behaves
// the same.
const settings: ModuleFactory = function (module: Module<SettingsExports>) {
	module.exports = {
		sidebar: (builder) => builder.buildLayout().map((key) => key.toUpperCase()),
	};
};
const holder = {
	// Method shorthand, which needs `function` put in front to compile on its own.
	method(this: void, module: Module<ValueExports>) {
		module.exports = { value: 'METHOD_MARKER'.toLowerCase() };
	},
};

function other(module: Module<ValueExports>): void {
	module.exports = { value: 'untouched' };
}

const FACTORIES: Record<string, ModuleFactory> = { settings, method: holder.method, other };

let removers: (() => void)[] = [];

beforeEach(() => {
	resetRegistry();
	removers = [];
});

afterEach(() => {
	for (const remove of removers) remove();

	Reflect.deleteProperty(globalThis, '__testHook');
});

describe('addCodePatch', () => {
	test('rewrites the module containing the snippet before it runs', () => {
		Reflect.set(globalThis, '__testHook', (layout: string[]) => ['extra', ...layout]);
		removers.push(
			addCodePatch({
				owner: 'test',
				find: '.buildLayout().map',
				replacements: [
					{
						match: /([\w$]+)\.buildLayout\(\)(?=\.map)/,
						replace: 'globalThis.__testHook($1.buildLayout())',
					},
				],
			}),
		);

		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);

		const exports: SettingsExports = require('settings');

		expect(exports.sidebar({ buildLayout: () => ['a', 'b'] })).toEqual(['EXTRA', 'A', 'B']);
		expect(require('other')).toEqual({ value: 'untouched' });
		expect(codePatchCount('test', '.buildLayout().map')).toBe(1);
		// Finders still see Discord's own source.
		expect(factorySource('settings')).toContain('builder.buildLayout().map');
	});

	test('compiles method-shorthand factories', () => {
		removers.push(
			addCodePatch({
				owner: 'test',
				find: 'METHOD_MARKER',
				replacements: [{ match: 'METHOD_MARKER', replace: 'PATCHED' }],
			}),
		);

		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);

		expect(require('method')).toEqual({ value: 'patched' });
	});

	test("keeps Discord's code when the patched source does not compile", () => {
		removers.push(
			addCodePatch({
				owner: 'test',
				find: '.buildLayout().map',
				replacements: [{ match: '.map(', replace: '.map((' }],
			}),
		);

		const { require } = createFakeWebpack({ ...FACTORIES });

		require.m = adoptRequire(require);

		const exports: SettingsExports = require('settings');

		expect(exports.sidebar({ buildLayout: () => ['a'] })).toEqual(['A']);
		expect(codePatchCount('test', '.buildLayout().map')).toBe(0);
	});

	test('patches factories added by later chunks', () => {
		removers.push(
			addCodePatch({
				owner: 'test',
				find: 'METHOD_MARKER',
				replacements: [{ match: 'METHOD_MARKER', replace: 'LATE' }],
			}),
		);

		const { require, loadChunk } = createFakeWebpack({ other });

		require.m = adoptRequire(require);
		loadChunk({ method: holder.method });

		expect(require('method')).toEqual({ value: 'late' });
	});
});
