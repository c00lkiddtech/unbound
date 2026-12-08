import { createLogger } from '@unbound-app/logger';

/** A webpack module record: what a factory fills in and the module cache holds. */
export type WebpackModule = { id: PropertyKey; exports: any; loaded?: boolean };

/** A webpack module factory, as stored in `__webpack_require__.m`. */
export type ModuleFactory = (
	this: any,
	module: WebpackModule,
	exports: any,
	require: WebpackRequire,
) => any;

/** Discord's `__webpack_require__`, with the module factories (`m`) and, on most builds, the cache (`c`). */
export type WebpackRequire = ((id: PropertyKey) => any) & {
	m?: Record<PropertyKey, ModuleFactory>;
	c?: Record<PropertyKey, WebpackModule>;
};

type ModuleListener = (module: WebpackModule) => void;

const logger = createLogger('Desktop', 'Webpack');
const WRAPPED = Symbol.for('unbound.webpack.wrapped');

// Every module whose factory has run, keyed by its id as a string, as object keys come back.
const loaded = new Map<string, WebpackModule>();
// The factories as Discord wrote them, for `byCode` filters.
const originals = new Map<string, ModuleFactory>();
const moduleListeners = new Set<ModuleListener>();
const requires: WebpackRequire[] = [];
const requireListeners = new Set<(require: WebpackRequire) => void>();

function record(module: WebpackModule): void {
	loaded.set(String(module.id), module);

	for (const listener of moduleListeners) {
		try {
			listener(module);
		} catch (error) {
			logger.error(`Failed to run a module listener for module ${String(module.id)}:`, error);
		}
	}
}

/**
 * @description Wraps a module factory so Unbound learns about the module once it has run, the way the mobile
 * client wraps Metro's factories. The wrapper keeps the original's source for `byCode`.
 * @param id The module id.
 * @param factory The factory Discord registered.
 * @returns The wrapper, or the factory itself when it is already wrapped.
 */
export function wrapFactory(id: PropertyKey, factory: ModuleFactory): ModuleFactory {
	if (Reflect.get(factory, WRAPPED)) {
		return factory;
	}

	originals.set(String(id), factory);

	const wrapped: ModuleFactory = function (this: any, module, exports, require) {
		const result = factory.call(this, module, exports, require);

		record(module);

		return result;
	};

	Object.defineProperties(wrapped, {
		[WRAPPED]: { value: true },
		toString: { value: () => factory.toString(), configurable: true },
	});

	return wrapped;
}

/**
 * @description Takes over a webpack runtime: wraps its current factories in place, catches factories later
 * chunks add through `m`, and records modules already in its cache.
 * @param require The runtime's `__webpack_require__`.
 * @param modules Its factory table, when caught before it is stored on `require.m`.
 * @returns The proxy to store as `require.m`, so later chunks' factories are wrapped too.
 */
export function adoptRequire(
	require: WebpackRequire,
	modules: Record<PropertyKey, ModuleFactory> | undefined = require.m,
): Record<PropertyKey, ModuleFactory> {
	const table = modules ?? {};

	for (const id of Object.keys(table)) {
		const factory = table[id];

		if (typeof factory === 'function') {
			table[id] = wrapFactory(id, factory);
		}
	}

	const proxy = new Proxy(table, {
		set(target, id, factory) {
			target[id] = typeof factory === 'function' ? wrapFactory(id, factory) : factory;

			return true;
		},
	});

	if (!requires.includes(require)) {
		requires.push(require);

		for (const listener of requireListeners) listener(require);
	}

	return proxy;
}

/**
 * @description Says whether a function assigning `m` is Discord's webpack runtime: it runs from a script served
 * over HTTP and its source builds module records with `exports:{}`.
 * @param candidate The function `m` is being set on.
 * @returns Whether it looks like Discord's `__webpack_require__`.
 */
export function looksLikeDiscordRuntime(candidate: WebpackRequire): boolean {
	const stack = new Error().stack ?? '';

	return stack.includes('http') && String(candidate).includes('exports:{}');
}

/**
 * @description Catches webpack runtimes as they start by trapping `Function.prototype.m`: webpack's runtime sets
 * `__webpack_require__.m = __webpack_modules__` before running any module, so the trap sees every factory.
 * @param isRuntime Decides whether a function setting `m` is a runtime to adopt.
 * @returns Removes the trap.
 */
export function installCapture(
	isRuntime: (candidate: WebpackRequire) => boolean = looksLikeDiscordRuntime,
): () => void {
	const previous = Object.getOwnPropertyDescriptor(Function.prototype, 'm');

	Object.defineProperty(Function.prototype, 'm', {
		configurable: true,
		set(this: WebpackRequire, modules: Record<PropertyKey, ModuleFactory>) {
			const value = isRuntime(this) ? adoptRequire(this, modules) : modules;

			Object.defineProperty(this, 'm', {
				value,
				configurable: true,
				enumerable: true,
				writable: true,
			});
		},
	});

	return () => {
		if (previous) {
			Object.defineProperty(Function.prototype, 'm', previous);
		} else {
			Reflect.deleteProperty(Function.prototype, 'm');
		}
	};
}

/**
 * @description Gets `__webpack_require__` by pushing a chunk into Discord's chunk array, for when the trap
 * missed the runtime. Factories that already ran are only known through the runtime's cache.
 * @param chunks The page's `webpackChunkdiscord_app` array.
 * @returns Whether a runtime was adopted.
 */
// UNKNOWN: read off `window`, where any script could have replaced it.
export function adoptFromChunks(chunks: unknown): boolean {
	if (!Array.isArray(chunks)) {
		return false;
	}

	let caught: WebpackRequire | undefined;

	chunks.push([[Symbol('unbound')], {}, (require: WebpackRequire) => (caught = require)]);
	chunks.pop();

	if (!caught) {
		return false;
	}

	caught.m = adoptRequire(caught);

	return true;
}

/**
 * @description Lists every module known so far: those whose factories Unbound saw run, then those only in a
 * runtime's cache.
 * @returns The modules, each once.
 */
export function* allModules(): Generator<WebpackModule> {
	yield* loaded.values();

	for (const require of requires) {
		if (!require.c) {
			continue;
		}

		for (const id of Object.keys(require.c)) {
			if (!loaded.has(id)) {
				yield require.c[id];
			}
		}
	}
}

/**
 * @description Gets a module by id.
 * @param id The module id.
 * @returns The module, or `undefined` when it has not loaded.
 */
export function getModule(id: PropertyKey): WebpackModule | undefined {
	const key = String(id);

	return loaded.get(key) ?? requires.find((require) => require.c?.[key])?.c?.[key];
}

/**
 * @description Gets the source of a module's factory, as Discord wrote it.
 * @param id The module id.
 * @returns The source, or an empty string when the factory is unknown.
 */
export function factorySource(id: PropertyKey): string {
	const key = String(id);
	const factory = originals.get(key) ?? requires.find((require) => require.m?.[key])?.m?.[key];

	return factory ? Function.prototype.toString.call(factory) : '';
}

/**
 * @description Subscribes to modules as their factories finish.
 * @param listener Called with each module after it loads.
 * @returns The unsubscribe.
 */
export function onModuleLoaded(listener: ModuleListener): () => void {
	moduleListeners.add(listener);

	return () => moduleListeners.delete(listener);
}

/**
 * @description Gets the first webpack runtime Unbound adopted.
 * @returns Its `__webpack_require__`, or `undefined` before Discord's webpack starts.
 */
export function getRequire(): WebpackRequire | undefined {
	return requires[0];
}

/**
 * @description Waits for Discord's webpack runtime.
 * @returns The first adopted `__webpack_require__`.
 */
export function waitForRequire(): Promise<WebpackRequire> {
	const existing = getRequire();

	if (existing) {
		return Promise.resolve(existing);
	}

	return new Promise((resolve) => {
		function listener(require: WebpackRequire): void {
			requireListeners.delete(listener);
			resolve(require);
		}

		requireListeners.add(listener);
	});
}

/** @description Forgets every runtime and module. For tests. */
export function resetRegistry(): void {
	loaded.clear();
	originals.clear();
	moduleListeners.clear();
	requires.length = 0;
	requireListeners.clear();
}
