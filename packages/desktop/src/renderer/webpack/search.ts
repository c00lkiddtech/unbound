import {
	byCode,
	byName,
	byProps,
	byPrototypes,
	byStoreName,
	type ModuleFilter,
} from '~/renderer/webpack/filters';
import {
	allModules,
	getModule,
	onModuleLoaded,
	type WebpackModule,
} from '~/renderer/webpack/registry';

// A property no real export has. A Proxy export that answers every key would match any `byProps`, so a value
// that returns something for this key is skipped.
const PROBE = '__unbound_probe__';

// The module id each filter last matched, by label, so repeated lookups check that module first.
const hits = new Map<string, string>();

function isSearchable(value: unknown): value is object {
	if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
		return false;
	}

	if (typeof window !== 'undefined' && (value === window || value === document)) {
		return false;
	}

	try {
		return Reflect.get(value, PROBE) === undefined;
	} catch {
		// A value whose property reads throw cannot be searched.
		return false;
	}
}

/**
 * @description Lists the values a filter is tried on for one module: the exports object, then each of its own
 * values, which covers default exports and the minified names Discord's modules export under.
 * @param exports A module's exports.
 * @returns The searchable values.
 */
// UNKNOWN: a module can export any value.
export function candidatesOf(exports: unknown): object[] {
	if (!isSearchable(exports)) {
		return [];
	}

	const candidates: object[] = [exports];
	let keys: string[] = [];

	try {
		keys = Object.keys(exports);
	} catch {
		// Exports that refuse enumeration are only tried whole.
	}

	for (const key of keys) {
		let value: unknown;

		try {
			value = Reflect.get(exports, key);
		} catch {
			// A getter for a module still initialising throws; it is skipped this time.
			continue;
		}

		if (value !== exports && isSearchable(value)) {
			candidates.push(value);
		}
	}

	return candidates;
}

/**
 * @description Tries a filter against one module.
 * @param module The module.
 * @param filter The filter.
 * @returns The matching value, or `undefined`.
 */
export function matchModule(module: WebpackModule, filter: ModuleFilter): any {
	if (filter.raw) {
		try {
			return filter(module.exports, module) ? module.exports : undefined;
		} catch {
			// A filter that throws on a module does not match it.
			return undefined;
		}
	}

	for (const candidate of candidatesOf(module.exports)) {
		try {
			if (filter(candidate, module)) {
				return candidate;
			}
		} catch {
			// A filter that throws on a value does not match it.
		}
	}

	return undefined;
}

/**
 * @description Finds the first loaded value matching a filter.
 * @param filter The filter.
 * @returns The value, or `undefined` when no loaded module matches yet.
 */
export function find<T = any>(filter: ModuleFilter): T | undefined {
	const hit = hits.get(filter.label);
	const cached = hit === undefined ? undefined : getModule(hit);

	if (cached) {
		const match = matchModule(cached, filter);

		if (match !== undefined) {
			return match as T;
		}
	}

	for (const module of allModules()) {
		const match = matchModule(module, filter);

		if (match !== undefined) {
			hits.set(filter.label, String(module.id));

			return match as T;
		}
	}

	return undefined;
}

/**
 * @description Finds every loaded value matching a filter, one per module.
 * @param filter The filter.
 * @returns The values.
 */
export function findAll<T = any>(filter: ModuleFilter): T[] {
	const matches: T[] = [];

	for (const module of allModules()) {
		const match = matchModule(module, filter);

		if (match !== undefined) {
			matches.push(match as T);
		}
	}

	return matches;
}

/**
 * @description Waits for a value matching a filter, resolving at once when one is already loaded.
 * @param filter The filter.
 * @param options An abort signal that rejects the wait.
 * @returns The value.
 */
export function waitFor<T = any>(
	filter: ModuleFilter,
	{ signal }: { signal?: AbortSignal } = {},
): Promise<T> {
	const existing = find<T>(filter);

	if (existing !== undefined) {
		return Promise.resolve(existing);
	}

	return new Promise((resolve, reject) => {
		const stop = onModuleLoaded((module) => {
			const match = matchModule(module, filter);

			if (match === undefined) return;

			stop();
			hits.set(filter.label, String(module.id));
			resolve(match as T);
		});

		signal?.addEventListener(
			'abort',
			() => {
				stop();
				reject(signal.reason);
			},
			{ once: true },
		);
	});
}

/**
 * @description Finds a value exposing every given property.
 * @param props The property names.
 * @returns The value, or `undefined`.
 */
export function findByProps<T = any>(...props: string[]): T | undefined {
	return find<T>(byProps(...props));
}

/**
 * @description Finds a class whose prototype exposes every given method.
 * @param methods The prototype method names.
 * @returns The class, or `undefined`.
 */
export function findByPrototypes<T = any>(...methods: string[]): T | undefined {
	return find<T>(byPrototypes(...methods));
}

/**
 * @description Finds a component or function by display name.
 * @param name The name.
 * @returns The component, or `undefined`.
 */
export function findByName<T = any>(name: string): T | undefined {
	return find<T>(byName(name));
}

/**
 * @description Finds a Flux store by name, such as `UserStore`.
 * @param name The store's name.
 * @returns The store, or `undefined`.
 */
export function findStore<T = any>(name: string): T | undefined {
	return find<T>(byStoreName(name));
}

/**
 * @description Finds a module's exports by snippets of its factory's source.
 * @param snippets Text the factory's source must contain.
 * @returns The exports, or `undefined`.
 */
export function findByCode<T = any>(...snippets: string[]): T | undefined {
	return find<T>(byCode(...snippets));
}

/** @description Forgets the search cache. For tests. */
export function resetSearchCache(): void {
	hits.clear();
}
