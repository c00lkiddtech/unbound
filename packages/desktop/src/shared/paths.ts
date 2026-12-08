import { join } from 'node:path';

/** Where Unbound keeps its settings, addons and the injected runtime. */
export type DataPaths = {
	root: string;
	settings: string;
	plugins: string;
	themes: string;
	/** The copy of `dist/` the injected Discord loads, so the checkout can move or be deleted. */
	runtime: string;
};

/** The addon kinds the desktop runtime loads. */
export type DesktopAddonKind = 'plugin' | 'theme';

/**
 * @description Picks the data folder: `UNBOUND_DATA_DIR` when set, else `~/Library/Application Support/Unbound`
 * on macOS and `~/.config/unbound` elsewhere.
 * @param home The user's home folder.
 * @param platform The value of `process.platform`.
 * @param env The environment to read `UNBOUND_DATA_DIR` from.
 * @returns The absolute data folder.
 */
export function resolveDataRoot(
	home: string,
	platform: NodeJS.Platform,
	env: Record<string, string | undefined> = {},
): string {
	const override = env.UNBOUND_DATA_DIR?.trim();

	if (override) {
		return override;
	}

	if (platform === 'darwin') {
		return join(home, 'Library', 'Application Support', 'Unbound');
	}

	return join(home, '.config', 'unbound');
}

/**
 * @description Lays out the files and folders under a data folder.
 * @param root The data folder.
 * @returns Its settings file, addon folders and runtime folder.
 */
export function dataPaths(root: string): DataPaths {
	return {
		root,
		settings: join(root, 'settings.json'),
		plugins: join(root, 'plugins'),
		themes: join(root, 'themes'),
		runtime: join(root, 'desktop'),
	};
}

/**
 * @description Names the folder that holds addons of one kind.
 * @param paths The data folder's layout.
 * @param kind The addon kind.
 * @returns The absolute folder.
 */
export function addonFolder(paths: DataPaths, kind: DesktopAddonKind): string {
	return kind === 'plugin' ? paths.plugins : paths.themes;
}
