import { factorySource, type WebpackModule } from '~/renderer/webpack/registry';

/** A module predicate, tried on each export of a module; `label` names it in logs and keys the search cache. */
// A raw filter is tried once on the whole exports object, and a match returns that object.
export type ModuleFilter = ((value: any, module: WebpackModule) => boolean) & {
	label: string;
	raw?: boolean;
};

function createFilter(
	label: string,
	test: (value: any, module: WebpackModule) => boolean,
	raw = false,
): ModuleFilter {
	return Object.assign(test, { label, raw });
}

/**
 * @description Reads the name React DevTools would show for a value: `displayName`, a function's `name`, or the
 * same through `memo` (`type`) and `forwardRef` (`render`) wrappers.
 * @param value The value to name.
 * @returns The name, or `undefined`.
 */
export function nameOf(value: any): string | undefined {
	if (!value) return;

	const direct = value.displayName ?? (typeof value === 'function' ? value.name : undefined);

	if (typeof direct === 'string' && direct) {
		return direct;
	}

	const inner = value.type ?? value.render;

	return inner && inner !== value ? nameOf(inner) : undefined;
}

/**
 * @description Builds a filter matching a value that exposes every given property, own or inherited.
 * @param props The property names.
 * @returns The filter.
 */
export function byProps(...props: string[]): ModuleFilter {
	return createFilter(`byProps(${props.join(', ')})`, (value) =>
		props.every((prop) => value[prop] !== undefined),
	);
}

/**
 * @description Builds a filter matching a class or constructor whose prototype exposes every given method.
 * @param methods The prototype method names.
 * @returns The filter.
 */
export function byPrototypes(...methods: string[]): ModuleFilter {
	return createFilter(
		`byPrototypes(${methods.join(', ')})`,
		(value) =>
			typeof value === 'function' &&
			Boolean(value.prototype) &&
			methods.every((method) => value.prototype[method] !== undefined),
	);
}

/**
 * @description Builds a filter matching a component or function by its display name.
 * @param name The name, as {@link nameOf} reads it.
 * @returns The filter.
 */
export function byName(name: string): ModuleFilter {
	return createFilter(`byName(${name})`, (value) => nameOf(value) === name);
}

/**
 * @description Builds a filter matching a Flux store by the name its `getName()` returns, such as `UserStore`.
 * @param name The store's name.
 * @returns The filter.
 */
export function byStoreName(name: string): ModuleFilter {
	return createFilter(
		`byStoreName(${name})`,
		(value) => typeof value.getName === 'function' && value.getName() === name,
	);
}

/**
 * @description Builds a raw filter matching a module whose factory source contains every snippet, for modules
 * whose exports have only minified names.
 * @param snippets Text the factory's source must contain.
 * @returns The filter; a match returns the module's whole exports.
 */
export function byCode(...snippets: string[]): ModuleFilter {
	return createFilter(
		`byCode(${snippets.join(', ')})`,
		(_value, module) => {
			const source = factorySource(module.id);

			return snippets.every((snippet) => source.includes(snippet));
		},
		true,
	);
}

/**
 * @description Combines filters so a value must match all of them.
 * @param filters The filters.
 * @returns The combined filter, raw only when every part is.
 */
export function all(...filters: ModuleFilter[]): ModuleFilter {
	return createFilter(
		`all(${filters.map((filter) => filter.label).join(', ')})`,
		(value, module) => filters.every((filter) => filter(value, module)),
		filters.every((filter) => filter.raw),
	);
}

/**
 * @description Combines filters so a value may match any of them.
 * @param filters The filters.
 * @returns The combined filter, raw only when every part is.
 */
export function any(...filters: ModuleFilter[]): ModuleFilter {
	return createFilter(
		`any(${filters.map((filter) => filter.label).join(', ')})`,
		(value, module) => filters.some((filter) => filter(value, module)),
		filters.every((filter) => filter.raw),
	);
}
