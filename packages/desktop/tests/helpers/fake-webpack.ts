import type { ModuleFactory, WebpackModule, WebpackRequire } from '~/renderer/webpack/registry';

/**
 * @description Builds a runtime shaped like webpack 5's: `__webpack_require__` with `m` assigned once (which the
 * capture trap sees), a module cache on `c`, and a chunk loader that adds factories through `require.m`.
 * @param factories The entry chunk's factories.
 * @returns The require and a function that loads another chunk.
 */
export function createFakeWebpack(factories: Record<string, ModuleFactory>) {
	const cache: Record<string, WebpackModule> = {};
	const modules = factories;

	const require = function (id: PropertyKey): WebpackModule['exports'] {
		const key = String(id);

		if (cache[key]) {
			return cache[key].exports;
		}

		const module: WebpackModule = (cache[key] = { id: key, loaded: false, exports: {} });

		modules[key].call(module.exports, module, module.exports, require);
		module.loaded = true;

		return module.exports;
	} as WebpackRequire;

	require.m = modules;
	require.c = cache;

	function loadChunk(more: Record<string, ModuleFactory>): void {
		for (const id of Object.keys(more)) require.m![id] = more[id];
	}

	return { require, loadChunk };
}
