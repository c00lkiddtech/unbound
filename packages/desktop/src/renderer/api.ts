import { after, before, createPatcher, instead } from 'possess';
import { createLogger } from '@unbound-app/logger';

import {
	find,
	findAll,
	findByCode,
	findByName,
	findByProps,
	findByPrototypes,
	findStore,
	waitFor,
} from '~/renderer/webpack/search';
import { getModule, getRequire, waitForRequire } from '~/renderer/webpack/registry';
import { createCommonModules } from '~/renderer/webpack/common';
import type { ThemeManager } from '~/renderer/themes/manager';
import type { PluginManager } from '~/renderer/plugins';
import * as filters from '~/renderer/webpack/filters';
import type { DesktopBridge } from '~/shared/bridge';
import type { Panel } from '~/renderer/ui/panel';
import { bucket } from '~/renderer/settings';

export type ApiParts = {
	version: string;
	bridge: DesktopBridge;
	plugins: () => PluginManager;
	themes: () => ThemeManager;
	panel: () => Panel;
};

/**
 * @description Builds `window.unbound` on desktop, the API plugins receive and DevTools can poke at. The
 * managers are read lazily because they are created after the API they are handed.
 * @param parts The version, bridge and managers.
 * @returns The API.
 */
export function createApi({ version, bridge, plugins, themes, panel }: ApiParts) {
	return {
		version,
		platform: 'desktop' as const,
		webpack: {
			find,
			findAll,
			findByProps,
			findByPrototypes,
			findByName,
			findStore,
			findByCode,
			waitFor,
			getModule,
			getRequire,
			waitForRequire,
			filters,
		},
		common: createCommonModules(),
		patcher: { create: createPatcher, before, after, instead },
		storage: { bucket },
		createLogger,
		native: bridge,
		get plugins() {
			return plugins();
		},
		get themes() {
			return themes();
		},
		get panel() {
			return panel();
		},
		reload: () => location.reload(),
	};
}

export type UnboundApi = ReturnType<typeof createApi>;
