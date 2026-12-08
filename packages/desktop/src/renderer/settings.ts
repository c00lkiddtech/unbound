import { createLogger } from '@unbound-app/logger';

import { isJsonObject, type Json, type JsonObject } from '~/shared/json';

/** A named, persisted group of settings, as on mobile. */
export type Bucket = {
	get<T>(key: string, fallback: T): T;
	set(key: string, value: Json): void;
	delete(key: string): void;
	/** Calls back after any setting in the bucket changes; returns the unsubscribe. */
	subscribe(listener: () => void): () => void;
};

type SettingsFile = Record<string, JsonObject>;

const logger = createLogger('Desktop', 'Settings');
const SAVE_DELAY_MS = 250;

let settings: SettingsFile = {};
let write: (text: string) => Promise<void> = async () => {};
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const subscribers = new Map<string, Set<() => void>>();

function save(): Promise<void> {
	clearTimeout(saveTimer);
	saveTimer = undefined;

	return write(JSON.stringify(settings, null, '\t')).catch((cause: unknown) => {
		logger.error('Failed to save settings:', cause);
	});
}

function scheduleSave(): void {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => void save(), SAVE_DELAY_MS);
}

function notify(name: string): void {
	for (const listener of subscribers.get(name) ?? []) {
		try {
			listener();
		} catch (error) {
			logger.error(`Failed to notify a subscriber of bucket ${name}:`, error);
		}
	}
}

/**
 * @description Loads the settings file and sets where changes are saved.
 * @param read Reads the file's text, or `null` when there is none yet.
 * @param persist Writes the file's text.
 */
export async function loadSettings(
	read: () => Promise<string | null>,
	persist: (text: string) => Promise<void>,
): Promise<void> {
	write = persist;
	settings = {};

	try {
		const text = await read();
		// UNKNOWN: settings.json is a file the user can edit.
		const parsed: unknown = text ? JSON.parse(text) : {};

		if (!isJsonObject(parsed)) return;

		for (const [name, bucket] of Object.entries(parsed)) {
			if (isJsonObject(bucket)) {
				settings[name] = bucket;
			}
		}
	} catch (error) {
		logger.error('Failed to read settings, starting from defaults:', error);
	}
}

/**
 * @description Gets a bucket, creating it on first write.
 * @param name The bucket's name, such as `plugins` or `plugin::author.example`.
 * @returns The bucket.
 */
export function bucket(name: string): Bucket {
	return {
		get<T>(key: string, fallback: T): T {
			const values = settings[name];

			return values && key in values ? (values[key] as T) : fallback;
		},
		set(key, value) {
			settings[name] = { ...settings[name], [key]: value };
			scheduleSave();
			notify(name);
		},
		delete(key) {
			if (!settings[name] || !(key in settings[name])) return;

			const { [key]: _removed, ...rest } = settings[name];

			settings[name] = rest;
			scheduleSave();
			notify(name);
		},
		subscribe(listener) {
			const listeners = subscribers.get(name) ?? new Set();

			listeners.add(listener);
			subscribers.set(name, listeners);

			return () => listeners.delete(listener);
		},
	};
}

/**
 * @description Writes pending changes now instead of after the save delay.
 * @returns Resolves once written.
 */
export function flushSettings(): Promise<void> {
	return saveTimer === undefined ? Promise.resolve() : save();
}
