/** The IPC channels between Unbound's main-process patcher and its preload. */
export const IPC = {
	/** Sync: the preload Discord gave the window, so Unbound's preload can run it after its own. */
	originalPreload: 'unbound:original-preload',
	/** Sync: the data folder and its addon folders. */
	paths: 'unbound:paths',
	/** Invoke: the raw text of `settings.json`, or `null` when it does not exist yet. */
	readSettings: 'unbound:settings:read',
	/** Invoke: replaces `settings.json` with the given text. */
	writeSettings: 'unbound:settings:write',
	/** Invoke: every addon of one kind found in the data folder. */
	listAddons: 'unbound:addons:list',
	/** Invoke: opens the data folder in Finder. */
	openDataFolder: 'unbound:open-data-folder',
	/** Main to renderer: an addon file changed on disk. */
	addonsChanged: 'unbound:addons:changed',
} as const;
