import { afterEach, describe, expect, test } from 'bun:test';

import {
	type Component,
	GLOBAL_HOOK,
	installSettingsLayout,
	ROOT_KEY,
	SECTION_KEY,
	unboundSection,
	withUnboundSection,
	type LayoutBuilder,
	type LayoutNode,
	type LayoutTypes,
} from '~/renderer/ui/settings-layout';
import {
	adoptRequire,
	codePatchCount,
	resetRegistry,
	type ModuleFactory,
} from '~/renderer/webpack/registry';

import { createFakeWebpack } from '../../helpers/fake-webpack';

type KeyTree = { key: string; type: number; children?: KeyTree[] };
type SidebarExports = { rows: (builder: LayoutBuilder) => string[] };
type Hook = { buildLayout(builder: LayoutBuilder): LayoutNode[] };
type SidebarModule = { exports: SidebarExports };

const PAGE: Component = () => 'page';
const ICON: Component = () => 'icon';
const TYPES: LayoutTypes = { SECTION: 10, SIDEBAR_ITEM: 20, PANEL: 30, CATEGORY: 50, CUSTOM: 190 };
const DISCORD_LAYOUT: LayoutNode[] = [
	{ key: 'user_section', type: 10 },
	{ key: 'billing_section', type: 10 },
];

function keysOf(node: LayoutNode): KeyTree {
	return { key: node.key, type: node.type, children: node.buildLayout?.().map(keysOf) };
}

afterEach(() => {
	Reflect.deleteProperty(globalThis, GLOBAL_HOOK);
	resetRegistry();
});

describe('withUnboundSection', () => {
	const section = () => unboundSection(TYPES, PAGE, ICON);

	test('puts Unbound first in the root layout, once', () => {
		const layout = withUnboundSection(
			{ key: ROOT_KEY, buildLayout: () => [...DISCORD_LAYOUT] },
			section,
		);

		expect(layout.map((node) => node.key)).toEqual([
			SECTION_KEY,
			'user_section',
			'billing_section',
		]);
		expect(withUnboundSection({ key: ROOT_KEY, buildLayout: () => layout }, section)).toBe(
			layout,
		);
	});

	test('leaves other layouts alone', () => {
		const layout = [...DISCORD_LAYOUT];

		expect(
			withUnboundSection({ key: 'user_section', buildLayout: () => layout }, section),
		).toBe(layout);
	});

	test('nests a sidebar item, panel, category and custom page, as Discord expects', () => {
		expect(keysOf(section())).toEqual({
			key: SECTION_KEY,
			type: 10,
			children: [
				{
					key: 'unbound_main',
					type: 20,
					children: [
						{
							key: 'unbound_main_panel',
							type: 30,
							children: [
								{
									key: 'unbound_main_category',
									type: 50,
									children: [
										{
											key: 'unbound_main_custom',
											type: 190,
											children: undefined,
										},
									],
								},
							],
						},
					],
				},
			],
		});
		expect(section().useTitle?.()).toBe('Unbound');
	});
});

describe('installSettingsLayout', () => {
	test("patches Discord's settings module so Unbound's section reaches the sidebar", () => {
		const settings = installSettingsLayout({
			react: () => undefined,
			mount: () => () => {},
			types: () => TYPES,
		});
		// Shaped like Discord's sidebar module: it builds the root layout, then maps it into rows.
		const factory: ModuleFactory = function (module: SidebarModule) {
			module.exports = { rows: (builder) => builder.buildLayout().map((node) => node.key) };
		};
		const { require } = createFakeWebpack({ sidebar: factory });

		require.m = adoptRequire(require);

		const exports: SidebarExports = require('sidebar');
		const rows = exports.rows({ key: ROOT_KEY, buildLayout: () => [...DISCORD_LAYOUT] });

		expect(rows).toEqual([SECTION_KEY, 'user_section', 'billing_section']);
		expect(settings.active()).toBe(true);
		expect(codePatchCount('Unbound settings', '.buildLayout().map')).toBe(1);
	});

	test("falls back to Discord's layout types when the lookup fails", () => {
		installSettingsLayout({
			react: () => undefined,
			mount: () => () => {},
			types: () => undefined,
		});

		const hook = Reflect.get(globalThis, GLOBAL_HOOK) as Hook;
		const [section] = hook.buildLayout({ key: ROOT_KEY, buildLayout: () => [] });

		expect(section.type).toBe(1);
		expect(section.buildLayout?.()[0].type).toBe(2);
	});
});
