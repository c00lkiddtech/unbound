import { createLogger } from '@unbound-app/logger';

import {
	adoptFromChunks,
	getRequire,
	installCapture,
	waitForRequire,
} from '~/renderer/webpack/registry';
import { createThemeManager, type ThemeManager } from '~/renderer/themes/manager';
import { createPluginManager, type PluginManager } from '~/renderer/plugins';
import { installSettingsLayout } from '~/renderer/ui/settings-layout';
import { installSettingsEntry } from '~/renderer/ui/settings-entry';
import { flushSettings, loadSettings } from '~/renderer/settings';
import { findByProps, waitFor } from '~/renderer/webpack/search';
import { installPanel, type Panel } from '~/renderer/ui/panel';
import { byProps } from '~/renderer/webpack/filters';
import type { DesktopBridge } from '~/shared/bridge';
import { createApi } from '~/renderer/api';

import { version } from '../../package.json';

const logger = createLogger('Desktop');

// How long to wait for webpack before warning that Discord's loading changed.
const WEBPACK_WARN_MS = 30_000;

// The preload exposes the bridge; without it the renderer was loaded some other way.
function isDesktopBridge(value: unknown): value is DesktopBridge {
	return (
		typeof value === 'object' && value !== null && Reflect.get(value, 'platform') === 'desktop'
	);
}

function bridgeOf(): DesktopBridge | undefined {
	const bridge: unknown = Reflect.get(window, 'UnboundNative');

	return isDesktopBridge(bridge) ? bridge : undefined;
}

function whenDomReady(): Promise<void> {
	if (document.readyState !== 'loading') {
		return Promise.resolve();
	}

	return new Promise((resolve) =>
		document.addEventListener('DOMContentLoaded', () => resolve(), { once: true }),
	);
}

// The trap catches webpack as it starts; if it missed (Discord changed how it boots), grab the runtime from
// the chunk array instead, which still finds modules through webpack's cache.
async function adoptLateWebpack(): Promise<void> {
	await whenDomReady();

	if (getRequire()) return;

	const chunks: unknown = Reflect.get(window, 'webpackChunkdiscord_app');

	if (adoptFromChunks(chunks)) {
		logger.warn(
			'Caught webpack from its chunk array; modules that loaded earlier are found through its cache.',
		);
	}
}

async function startAddons(
	bridge: DesktopBridge,
	plugins: PluginManager,
	themes: ThemeManager,
): Promise<void> {
	await loadSettings(
		() => bridge.readSettings(),
		(text) => bridge.writeSettings(text),
	);
	await whenDomReady();
	await themes.load();

	const warning = setTimeout(
		() =>
			logger.warn(
				`Discord's webpack was not found after ${WEBPACK_WARN_MS / 1000}s; plugins are waiting.`,
			),
		WEBPACK_WARN_MS,
	);

	await waitForRequire();
	// Plugins patch Discord's modules, so they start once Flux, which nearly every plugin touches, has loaded.
	await waitFor(byProps('dispatch', 'subscribe', 'unsubscribe', 'register'));
	clearTimeout(warning);

	await plugins.load();
	await plugins.startEnabled();

	bridge.onAddonsChanged((kind) => {
		const reload = kind === 'plugin' ? plugins.reload() : themes.reload();

		reload.catch((cause: unknown) => logger.error(`Failed to hot reload ${kind}s:`, cause));
	});
}

function boot(): void {
	if (Reflect.has(window, 'unbound')) {
		return;
	}

	// Before capture, so the patch reaches Discord's settings module whenever its chunk loads.
	const settingsHost: { mount?: (container: HTMLElement) => () => void } = {};
	const settingsLayout = installSettingsLayout({
		react: () => findByProps('useState', 'createElement', 'Fragment'),
		mount: (container) => settingsHost.mount?.(container) ?? (() => {}),
	});

	installCapture();

	const bridge = bridgeOf();

	if (!bridge) {
		logger.error("UnboundNative is missing, so Unbound's preload did not run in this window.");

		return;
	}

	let panel: Panel | undefined;
	const plugins: PluginManager = createPluginManager({
		list: () => bridge.listAddons('plugin'),
		shared: () => api,
	});
	const themes: ThemeManager = createThemeManager({
		list: () => bridge.listAddons('theme'),
		document,
	});
	const api = createApi({
		version,
		bridge,
		plugins: () => plugins,
		themes: () => themes,
		panel: () => (panel ??= installPanel({ document, plugins, themes, bridge, version })),
	});

	Object.defineProperty(window, 'unbound', { value: api, configurable: true });
	window.addEventListener('beforeunload', () => void flushSettings());

	void adoptLateWebpack();
	void whenDomReady().then(() => {
		const settingsPanel = (panel ??= installPanel({
			document,
			plugins,
			themes,
			bridge,
			version,
		}));

		settingsHost.mount = (container) => settingsPanel.mount(container);
		// Only used when the settings patch did not reach Discord's code.
		installSettingsEntry({
			document,
			open: () => settingsPanel.open(),
			skip: () => settingsLayout.active(),
		});
	});

	startAddons(bridge, plugins, themes).catch((cause: unknown) => {
		logger.error('Failed to start addons:', cause);
	});

	logger.info(
		`Unbound desktop ${version} loaded; open it from the top of Discord's settings or press Cmd+Shift+U.`,
	);
}

boot();
