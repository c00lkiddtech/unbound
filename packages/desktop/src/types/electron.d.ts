/**
 * The slice of Electron's API Unbound uses, declared here instead of depending on the `electron` package.
 */
declare module 'electron' {
	export type WebPreferences = {
		preload?: string;
		sandbox?: boolean;
		contextIsolation?: boolean;
	};

	export type BrowserWindowConstructorOptions = {
		title?: string;
		webPreferences?: WebPreferences;
	};

	// UNKNOWN: IPC messages carry any structured-cloneable value.
	export type IpcSend = (channel: string, ...args: unknown[]) => void;

	export type WebContents = {
		readonly id: number;
		send: IpcSend;
		isDestroyed(): boolean;
		once(event: 'destroyed', listener: () => void): void;
	};

	export class BrowserWindow {
		constructor(options?: BrowserWindowConstructorOptions);
		readonly webContents: WebContents;
	}

	export type IpcMainEvent = { sender: WebContents; returnValue: unknown };

	export type IpcMainInvokeEvent = { sender: WebContents };

	// UNKNOWN: IPC messages carry any structured-cloneable value.
	export type IpcMainListener = (event: IpcMainEvent, ...args: unknown[]) => void;

	// UNKNOWN: an invoke handler receives and answers with any structured-cloneable value.
	export type IpcInvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

	export const ipcMain: {
		on(channel: string, listener: IpcMainListener): void;
		handle(channel: string, listener: IpcInvokeHandler): void;
	};

	export type IpcRendererEvent = { sender: object };

	// UNKNOWN: IPC messages carry any structured-cloneable value.
	export type IpcRendererListener = (event: IpcRendererEvent, ...args: unknown[]) => void;

	// UNKNOWN: the main process answers a sync message with any structured-cloneable value.
	export type IpcSendSync = (channel: string, ...args: unknown[]) => unknown;

	// UNKNOWN: an invoke resolves with whatever the main process's handler returned.
	export type IpcInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

	export const ipcRenderer: {
		sendSync: IpcSendSync;
		invoke: IpcInvoke;
		on(channel: string, listener: IpcRendererListener): void;
		removeListener(channel: string, listener: IpcRendererListener): void;
	};

	// UNKNOWN: a bridged function may return any value the page can receive.
	export type ContextBridgeFunction = (...args: never[]) => unknown;

	export type ContextBridgeValue =
		| string
		| number
		| boolean
		| null
		| undefined
		| ContextBridgeFunction
		| ContextBridgeApi;

	export type ContextBridgeApi = { [key: string]: ContextBridgeValue };

	export const contextBridge: {
		exposeInMainWorld(key: string, api: ContextBridgeApi): void;
	};

	// UNKNOWN: the script's completion value can be anything.
	export type ExecuteJavaScript = (code: string) => Promise<unknown>;

	export const webFrame: {
		executeJavaScript: ExecuteJavaScript;
	};

	export type HeadersReceivedDetails = {
		url: string;
		resourceType: string;
		responseHeaders?: Record<string, string[]>;
	};

	export type HeadersReceivedResponse = {
		cancel?: boolean;
		responseHeaders?: Record<string, string[]>;
		statusLine?: string;
	};

	export type HeadersReceivedListener = (
		details: HeadersReceivedDetails,
		callback: (response: HeadersReceivedResponse) => void,
	) => void;

	export type WebRequestFilter = { urls: string[] };

	export type WebRequest = {
		onHeadersReceived(
			...args:
				| [HeadersReceivedListener | null]
				| [WebRequestFilter, HeadersReceivedListener | null]
		): void;
	};

	export const session: {
		readonly defaultSession: { readonly webRequest: WebRequest };
	};

	export const app: {
		whenReady(): Promise<void>;
		once(event: 'ready', listener: () => void): void;
		getPath(name: 'appData' | 'userData' | 'home'): string;
	};

	export const shell: {
		openPath(path: string): Promise<string>;
	};
}
