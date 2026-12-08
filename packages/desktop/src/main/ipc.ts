import { ipcMain, shell } from 'electron';

import { listAddons, readSettingsFile, writeSettingsFile } from '~/main/addon-files';
import { addonFolder, type DataPaths } from '~/shared/paths';
import { IPC } from '~/shared/ipc-channels';

/**
 * @description Answers the preload's requests: Discord's original preload for each window, the data paths,
 * settings, addon listings and opening the data folder.
 * @param paths The data folder's layout.
 * @param originalPreloads Discord's preload for each injected window, by webContents id.
 */
export function registerIpc(paths: DataPaths, originalPreloads: Map<number, string>): void {
	ipcMain.on(IPC.originalPreload, (event) => {
		event.returnValue = originalPreloads.get(event.sender.id) ?? null;
	});

	ipcMain.on(IPC.paths, (event) => {
		event.returnValue = paths;
	});

	ipcMain.handle(IPC.readSettings, () => readSettingsFile(paths.settings));

	ipcMain.handle(IPC.writeSettings, (_event, text) => writeSettingsFile(paths.settings, text));

	ipcMain.handle(IPC.listAddons, (_event, kind) => {
		if (kind !== 'plugin' && kind !== 'theme') {
			throw new Error(`Unknown addon kind ${String(kind)}`);
		}

		return listAddons(addonFolder(paths, kind));
	});

	ipcMain.handle(IPC.openDataFolder, async () => {
		await shell.openPath(paths.root);
	});
}
