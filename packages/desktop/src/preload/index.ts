import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AddonListing, DesktopBridge } from '~/shared/bridge';
import type { DataPaths, DesktopAddonKind } from '~/shared/paths';
import { runtimeDir } from '~/shared/runtime-dir';
import { IPC } from '~/shared/ipc-channels';

const paths = ipcRenderer.sendSync(IPC.paths) as DataPaths;

const bridge: DesktopBridge = {
	platform: 'desktop',
	os: process.platform,
	paths,
	readSettings: () => ipcRenderer.invoke(IPC.readSettings) as Promise<string | null>,
	writeSettings: async (text) => {
		await ipcRenderer.invoke(IPC.writeSettings, text);
	},
	listAddons: (kind) => ipcRenderer.invoke(IPC.listAddons, kind) as Promise<AddonListing>,
	openDataFolder: async () => {
		await ipcRenderer.invoke(IPC.openDataFolder);
	},
	onAddonsChanged(callback) {
		// UNKNOWN: IPC payloads are untyped; the main process sends an addon kind.
		function listener(_event: IpcRendererEvent, kind: unknown): void {
			if (kind === 'plugin' || kind === 'theme') {
				callback(kind satisfies DesktopAddonKind);
			}
		}

		ipcRenderer.on(IPC.addonsChanged, listener);

		return () => ipcRenderer.removeListener(IPC.addonsChanged, listener);
	},
};

contextBridge.exposeInMainWorld('UnboundNative', bridge);

// Run in the page's own world before Discord's scripts, so the renderer can catch webpack as it starts.
try {
	webFrame
		.executeJavaScript(readFileSync(join(runtimeDir(), 'renderer.js'), 'utf8'))
		.catch((cause: unknown) => console.error('[Unbound] Failed to start the renderer:', cause));
} catch (error) {
	console.error('[Unbound] Failed to read the renderer bundle:', error);
}

const original = ipcRenderer.sendSync(IPC.originalPreload);

if (typeof original === 'string') {
	require(original);
}
