import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PACKAGE = join(import.meta.dir, '..', '..');

// A stand-in for Electron's built-in module, recording what Unbound and "Discord" do with it.
const ELECTRON_MOCK = `
const calls = (globalThis.__calls = { ipc: {}, handles: {}, appPath: null, ready: null });
let nextId = 1;
class BrowserWindow {
	constructor(options) {
		this.options = options;
		this.webContents = { id: nextId++, once() {}, isDestroyed: () => false, send() {} };
	}
}
module.exports = {
	BrowserWindow,
	app: {
		getPath: () => process.env.FAKE_HOME,
		once: (event, listener) => (calls.ready = listener),
		setAppPath: (path) => (calls.appPath = path),
	},
	ipcMain: {
		on: (channel, listener) => (calls.ipc[channel] = listener),
		handle: (channel, listener) => (calls.handles[channel] = listener),
	},
	session: { defaultSession: { webRequest: { onHeadersReceived() {} } } },
	shell: { openPath: async () => '' },
};
`;

// Discord's main process, reduced to creating its main window and a splash window.
const DISCORD_MAIN = `
const { BrowserWindow } = require('electron');
globalThis.__main = new BrowserWindow({ title: 'Discord', webPreferences: { preload: '/discord/preload.js' } });
globalThis.__splash = new BrowserWindow({ webPreferences: { preload: '/discord/splash.js' } });
globalThis.__subclass = BrowserWindow.name;
`;

const RUNNER = `
const { boot } = require(process.env.UNBOUND_MAIN);
boot(process.env.SHIM_DIR);
const calls = globalThis.__calls;
const event = { sender: globalThis.__main.webContents, returnValue: undefined };
calls.ipc['unbound:original-preload'](event);
console.log(JSON.stringify({
	main: globalThis.__main.options.webPreferences,
	splash: globalThis.__splash.options.webPreferences,
	subclass: globalThis.__subclass,
	originalPreload: event.returnValue,
	appPath: calls.appPath,
	readyRegistered: typeof calls.ready === 'function',
	handles: Object.keys(calls.handles).sort(),
}));
process.exit(0);
`;

type WebPreferences = { preload?: string; sandbox?: boolean };

type BootResult = {
	main: WebPreferences;
	splash: WebPreferences;
	subclass: string;
	originalPreload: string;
	appPath: string;
	readyRegistered: boolean;
	handles: string[];
};

let result: BootResult;
let resources: string;

beforeAll(() => {
	const build = Bun.spawnSync(['bun', 'scripts/build.ts'], { cwd: PACKAGE });

	expect(build.exitCode).toBe(0);

	const root = mkdtempSync(join(tmpdir(), 'unbound-boot-'));

	resources = join(root, 'Resources');
	mkdirSync(join(root, 'node_modules', 'electron'), { recursive: true });
	writeFileSync(join(root, 'node_modules', 'electron', 'index.js'), ELECTRON_MOCK);
	// Electron reads `_app.asar` as an archive; a folder with the same name stands in for it under Node.
	mkdirSync(join(resources, '_app.asar'), { recursive: true });
	mkdirSync(join(resources, 'app.asar'));
	writeFileSync(
		join(resources, '_app.asar', 'package.json'),
		JSON.stringify({ name: 'discord', main: 'main.js' }),
	);
	writeFileSync(join(resources, '_app.asar', 'main.js'), DISCORD_MAIN);
	writeFileSync(join(root, 'runner.js'), RUNNER);

	const run = Bun.spawnSync(['node', join(root, 'runner.js')], {
		env: {
			...process.env,
			NODE_PATH: join(root, 'node_modules'),
			FAKE_HOME: root,
			UNBOUND_DATA_DIR: join(root, 'data'),
			UNBOUND_MAIN: join(PACKAGE, 'dist', 'main.js'),
			SHIM_DIR: join(resources, 'app.asar'),
		},
	});

	if (run.exitCode !== 0) {
		throw new Error(run.stderr.toString());
	}

	result = JSON.parse(run.stdout.toString().trim().split('\n').at(-1)!);
});

describe('boot', () => {
	test("puts Unbound's preload into Discord's main window and remembers Discord's", () => {
		expect(result.main.preload).toBe(join(PACKAGE, 'dist', 'preload.js'));
		expect(result.main.sandbox).toBe(false);
		expect(result.originalPreload).toBe('/discord/preload.js');
		expect(result.subclass).toBe('BrowserWindow');
	});

	test('leaves windows without a title alone', () => {
		expect(result.splash).toEqual({ preload: '/discord/splash.js' });
	});

	test("hands over to Discord's archive and registers its IPC", () => {
		expect(result.appPath).toBe(join(resources, '_app.asar'));
		expect(result.readyRegistered).toBe(true);
		expect(result.handles).toEqual([
			'unbound:addons:list',
			'unbound:open-data-folder',
			'unbound:settings:read',
			'unbound:settings:write',
		]);
	});
});
