import type { DataPaths, DesktopAddonKind } from '~/shared/paths';
import type { DesktopManifest } from '~/shared/manifest';

/** An addon found in the data folder, with the text of its `main` file. */
export type AddonEntry = { folder: string; manifest: DesktopManifest; source: string };

/** A folder in the data folder that could not be read as an addon. */
export type AddonProblem = { folder: string; error: string };

/** What the main process reports for one addon kind. */
export type AddonListing = { addons: AddonEntry[]; problems: AddonProblem[] };

/**
 * `window.UnboundNative` on desktop: the preload's bridge to the main process. It has no `log`, so the shared
 * logger writes to the DevTools console.
 */
export type DesktopBridge = {
	platform: 'desktop';
	os: string;
	paths: DataPaths;
	readSettings(): Promise<string | null>;
	writeSettings(text: string): Promise<void>;
	listAddons(kind: DesktopAddonKind): Promise<AddonListing>;
	openDataFolder(): Promise<void>;
	/** Calls back with the changed kind whenever an addon file changes; returns the unsubscribe. */
	onAddonsChanged(callback: (kind: DesktopAddonKind) => void): () => void;
};
