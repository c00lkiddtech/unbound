import { createLogger } from '@unbound-app/logger';
import { createPatcher } from 'possess';

import { supportsDesktop, type DesktopManifest } from '~/shared/manifest';
import type { AddonEntry, AddonListing } from '~/shared/bridge';
import { bucket, type Bucket } from '~/renderer/settings';
import { messageOf } from '~/shared/message-of';

/** What a plugin's `main` file exports, as `module.exports` or `export default`. */
export type PluginExports = {
	start?(): void | Promise<void>;
	stop?(): void | Promise<void>;
};

/** The `module` a plugin's source assigns its exports to. */
type PluginModule = { exports: unknown };

/** The API one plugin receives as `unbound`: the shared API plus a patcher and settings of its own. */
export type PluginApi = {
	manifest: DesktopManifest;
	patcher: ReturnType<typeof createPatcher>;
	settings: Bucket;
	logger: ReturnType<typeof createLogger>;
};

/** One plugin as the manager tracks it. */
export type PluginRecord = {
	folder: string;
	manifest: DesktopManifest;
	source: string;
	running: boolean;
	/** Why the plugin cannot run or last failed to start. */
	failure?: string;
};

type Running = { exports: PluginExports; api: PluginApi };

export type PluginManagerOptions = {
	/** Reads the plugin folder. */
	list: () => Promise<AddonListing>;
	/** Returns the API every plugin shares, merged into each plugin's own. */
	shared: () => object;
	/** The bucket holding which plugins are enabled. Defaults to the `plugins` bucket. */
	settings?: Bucket;
};

export type PluginManager = ReturnType<typeof createPluginManager>;

const logger = createLogger('Desktop', 'Plugins');
const NOT_DESKTOP = 'Written for mobile: its manifest has no platforms.desktop';

/**
 * @description Runs a plugin's source as a CommonJS module with `unbound` in scope.
 * @param entry The plugin.
 * @param api The API it receives.
 * @returns Its exports: `export default` when present, else `module.exports`, called when it is a function.
 */
export function evaluatePlugin(entry: AddonEntry, api: PluginApi): PluginExports {
	const module: PluginModule = { exports: {} };
	const sourceUrl = `unbound:///plugins/${entry.manifest.id}/${entry.manifest.main}`;
	// oxlint-disable-next-line typescript/no-implied-eval -- running the user's installed plugin is the feature.
	const run = new Function(
		'module',
		'exports',
		'unbound',
		`${entry.source}\n//# sourceURL=${sourceUrl}`,
	);

	run(module, module.exports, api);

	return pluginExportsOf(module.exports, api);
}

// UNKNOWN: whatever the plugin's source assigned to `module.exports`.
function pluginExportsOf(value: unknown, api: PluginApi): PluginExports {
	const exported =
		typeof value === 'object' && value !== null && 'default' in value ? value.default : value;
	const resolved =
		typeof exported === 'function' ? Reflect.apply(exported, undefined, [api]) : exported;

	if (typeof resolved !== 'object' || resolved === null) {
		return {};
	}

	const start: unknown = Reflect.get(resolved, 'start');
	const stop: unknown = Reflect.get(resolved, 'stop');

	return {
		start: typeof start === 'function' ? () => Reflect.apply(start, resolved, []) : undefined,
		stop: typeof stop === 'function' ? () => Reflect.apply(stop, resolved, []) : undefined,
	};
}

/**
 * @description Creates the manager that loads, starts and stops desktop plugins. A plugin that throws while
 * starting is recorded as failed and stays enabled, so fixing its file and saving retries it.
 * @param options Where plugins come from and the API they share.
 * @returns The manager.
 */
export function createPluginManager({
	list,
	shared,
	settings = bucket('plugins'),
}: PluginManagerOptions) {
	const records = new Map<string, PluginRecord>();
	const running = new Map<string, Running>();
	const listeners = new Set<() => void>();

	function changed(): void {
		for (const listener of listeners) listener();
	}

	function enabledIds(): Record<string, boolean> {
		return settings.get<Record<string, boolean>>('enabled', {});
	}

	function isEnabled(id: string): boolean {
		return enabledIds()[id] === true;
	}

	async function start(id: string): Promise<void> {
		const record = records.get(id);

		if (!record || record.running || !supportsDesktop(record.manifest)) return;

		const api: PluginApi = {
			...shared(),
			manifest: record.manifest,
			patcher: createPatcher(`plugin::${id}`),
			settings: bucket(`plugin::${id}`),
			logger: createLogger('Plugin', record.manifest.name),
		};

		try {
			const exports = evaluatePlugin(record, api);

			await exports?.start?.();
			running.set(id, { exports: exports ?? {}, api });
			record.running = true;
			record.failure = undefined;
			logger.success(`Started ${record.manifest.name}`);
		} catch (error) {
			api.patcher.unpatchAll();
			record.failure = messageOf(error);
			logger.error(`Failed to start plugin ${id}:`, error);
		}

		changed();
	}

	async function stop(id: string): Promise<void> {
		const instance = running.get(id);
		const record = records.get(id);

		if (!instance) return;

		try {
			await instance.exports.stop?.();
		} catch (error) {
			logger.error(`Failed to stop plugin ${id}:`, error);
		}

		instance.api.patcher.unpatchAll();
		running.delete(id);

		if (record) {
			record.running = false;
		}

		changed();
	}

	async function load(): Promise<void> {
		const { addons, problems } = await list();

		records.clear();

		for (const entry of addons) {
			records.set(entry.manifest.id, {
				folder: entry.folder,
				manifest: entry.manifest,
				source: entry.source,
				running: running.has(entry.manifest.id),
				failure: supportsDesktop(entry.manifest) ? undefined : NOT_DESKTOP,
			});
		}

		for (const problem of problems) {
			logger.warn(`Skipped plugin folder ${problem.folder}: ${problem.error}`);
		}

		changed();
	}

	async function startEnabled(): Promise<void> {
		for (const id of records.keys()) {
			if (isEnabled(id)) {
				await start(id);
			}
		}
	}

	return {
		load,
		start,
		stop,
		startEnabled,
		isEnabled,
		/** @description Snapshots every plugin, sorted by name. */
		list(): PluginRecord[] {
			return [...records.values()].map((record) => ({ ...record }));
		},
		async enable(id: string): Promise<void> {
			settings.set('enabled', { ...enabledIds(), [id]: true });
			await start(id);
		},
		async disable(id: string): Promise<void> {
			const { [id]: _removed, ...rest } = enabledIds();

			settings.set('enabled', rest);
			await stop(id);
		},
		async toggle(id: string): Promise<void> {
			await (isEnabled(id) ? this.disable(id) : this.enable(id));
		},
		/**
		 * @description Re-reads the plugin folder after a file changed: stops plugins whose source changed or that
		 * were removed, then starts every enabled plugin that is not running.
		 */
		async reload(): Promise<void> {
			const before = new Map([...records].map(([id, record]) => [id, record.source]));
			const { addons } = await list();
			const after = new Map(addons.map((entry) => [entry.manifest.id, entry.source]));

			for (const id of running.keys()) {
				if (after.get(id) !== before.get(id)) {
					await stop(id);
				}
			}

			await load();
			await startEnabled();
		},
		/** @description Calls back after any plugin starts, stops or changes; returns the unsubscribe. */
		subscribe(listener: () => void): () => void {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
	};
}
