import { createLogger } from '@unbound-app/logger';

import type { AddonEntry, AddonListing } from '~/shared/bridge';
import { bucket, type Bucket } from '~/renderer/settings';
import { themeCss } from '~/renderer/themes/css';
import { messageOf } from '~/shared/message-of';

/** One theme as the manager tracks it. */
export type ThemeRecord = { folder: string; manifest: AddonEntry['manifest']; failure?: string };

export type ThemeManagerOptions = {
	list: () => Promise<AddonListing>;
	document: Document;
	settings?: Bucket;
};

export type ThemeManager = ReturnType<typeof createThemeManager>;

const logger = createLogger('Desktop', 'Themes');
const STYLE_ID = 'unbound-theme';

/**
 * @description Creates the manager that applies one theme at a time, as on mobile, through a single `<style>`.
 * @param options Where themes come from, the document to style and the bucket that remembers the applied theme.
 * @returns The manager.
 */
export function createThemeManager({
	list,
	document,
	settings = bucket('themes'),
}: ThemeManagerOptions) {
	const entries = new Map<string, AddonEntry>();
	const failures = new Map<string, string>();
	const listeners = new Set<() => void>();

	function changed(): void {
		for (const listener of listeners) listener();
	}

	function styleElement(): HTMLStyleElement {
		const existing = document.getElementById(STYLE_ID);

		if (existing instanceof document.defaultView!.HTMLStyleElement) {
			return existing;
		}

		const style = document.createElement('style');

		style.id = STYLE_ID;
		(document.head ?? document.documentElement).appendChild(style);

		return style;
	}

	function applied(): string | null {
		return settings.get<string | null>('applied', null);
	}

	function render(): void {
		const id = applied();
		const entry = id ? entries.get(id) : undefined;

		if (!entry) {
			document.getElementById(STYLE_ID)?.remove();

			return;
		}

		try {
			styleElement().textContent = themeCss(entry.manifest.main, entry.source);
			failures.delete(entry.manifest.id);
		} catch (error) {
			failures.set(entry.manifest.id, messageOf(error));
			document.getElementById(STYLE_ID)?.remove();
			logger.error(`Failed to apply theme ${entry.manifest.id}:`, error);
		}
	}

	async function load(): Promise<void> {
		const { addons, problems } = await list();

		entries.clear();

		for (const entry of addons) entries.set(entry.manifest.id, entry);

		for (const problem of problems)
			logger.warn(`Skipped theme folder ${problem.folder}: ${problem.error}`);

		render();
		changed();
	}

	return {
		load,
		/** @description Re-reads the theme folder and re-applies the current theme. */
		reload: load,
		applied,
		/** @description Snapshots every theme, sorted by name. */
		list(): ThemeRecord[] {
			return [...entries.values()].map((entry) => ({
				folder: entry.folder,
				manifest: entry.manifest,
				failure: failures.get(entry.manifest.id),
			}));
		},
		/**
		 * @description Applies a theme, or Discord's own colours when `id` is `null`.
		 * @param id The theme's id.
		 */
		apply(id: string | null): void {
			if (id !== null && !entries.has(id)) {
				throw new Error(`No theme with id ${id}`);
			}

			settings.set('applied', id);
			render();
			changed();
		},
		/** @description Calls back after the applied theme or the theme list changes; returns the unsubscribe. */
		subscribe(listener: () => void): () => void {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
	};
}
