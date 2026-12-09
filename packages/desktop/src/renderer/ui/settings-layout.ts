import { createLogger } from '@unbound-app/logger';

import { addCodePatch } from '~/renderer/webpack/registry';
import { findByProps } from '~/renderer/webpack/search';

/** What a React component returns; Unbound only hands it back to React. */
export type ReactNode = object | string | null;

/** A function component. */
export type Component = () => ReactNode;

/** The props Unbound passes to the elements it draws. */
export type ElementProps = {
	ref?: Ref<HTMLElement | null>;
	width?: number;
	height?: number;
	viewBox?: string;
	fill?: string;
	d?: string;
	'aria-hidden'?: boolean;
};

/** A ref, as `useRef` returns it. */
export type Ref<T> = { current: T };

/**
 * A node of Discord's settings layout. Discord builds the settings sidebar and pages from a tree of these: each
 * node has a key and a numeric type, and its children come from `buildLayout`.
 */
export type LayoutNode = {
	key: string;
	type: number;
	buildLayout?: () => LayoutNode[];
	useTitle?: () => string;
	icon?: Component;
	Component?: Component;
	useSearchTerms?: () => string[];
};

/** The object Discord calls `buildLayout()` on before mapping the result into the sidebar. */
export type LayoutBuilder = { key?: string; buildLayout(): LayoutNode[] };

/** Discord's numeric layout node types. */
export type LayoutTypes = {
	SECTION: number;
	SIDEBAR_ITEM: number;
	PANEL: number;
	CATEGORY: number;
	CUSTOM: number;
};

export type SettingsLayoutOptions = {
	/** React, from Discord's webpack. */
	react: () => ReactLike | undefined;
	/** Draws Unbound's settings into an element, returning a function that removes them. */
	mount: (container: HTMLElement) => () => void;
	/** Discord's layout types, when found; defaults to the values Discord ships today. */
	types?: () => Partial<LayoutTypes> | undefined;
};

/** The few React functions the page component needs. */
export type ReactLike = {
	createElement: (
		type: string | Component,
		props?: ElementProps | null,
		...children: ReactNode[]
	) => ReactNode;
	useEffect: (effect: () => void | (() => void), deps?: readonly []) => void;
	useRef: <T>(initial: T) => Ref<T>;
};

/** What `installSettingsLayout` returns. */
export type SettingsLayout = {
	/** Whether Unbound's section has been added to a layout yet. */
	active: () => boolean;
};

/** Marks a layout as already holding Unbound's section. */
export const SECTION_KEY = 'unbound_section';
/** The root layout's key, the only builder Unbound adds to. */
export const ROOT_KEY = '$Root';
/** The code the settings sidebar module contains, which the patch looks for. */
export const LAYOUT_FIND = '.buildLayout().map';
/** Where `installSettingsLayout` exposes its hook for the patched code. */
export const GLOBAL_HOOK = '__unboundSettingsLayout';

// The values Discord's layout enum held when this was written; looked up again at runtime.
const FALLBACK_TYPES: LayoutTypes = {
	SECTION: 1,
	SIDEBAR_ITEM: 2,
	PANEL: 3,
	CATEGORY: 5,
	CUSTOM: 19,
};
const ICON_PATH =
	'M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5Z';

const logger = createLogger('Desktop', 'Settings');

/**
 * @description Builds Unbound's section of the settings layout: a section holding one sidebar item, whose page
 * draws Unbound's settings.
 * @param types Discord's layout types.
 * @param component The component the page renders.
 * @param icon Renders the sidebar icon.
 * @returns The section node.
 */
export function unboundSection(
	types: LayoutTypes,
	component: Component,
	icon: Component,
): LayoutNode {
	const title = () => 'Unbound';
	const custom: LayoutNode = {
		key: 'unbound_main_custom',
		type: types.CUSTOM,
		Component: component,
		useSearchTerms: () => ['Unbound', 'Plugins', 'Themes'],
	};
	const category: LayoutNode = {
		key: 'unbound_main_category',
		type: types.CATEGORY,
		buildLayout: () => [custom],
	};
	const panel: LayoutNode = {
		key: 'unbound_main_panel',
		type: types.PANEL,
		useTitle: title,
		buildLayout: () => [category],
	};
	const item: LayoutNode = {
		key: 'unbound_main',
		type: types.SIDEBAR_ITEM,
		useTitle: title,
		icon,
		buildLayout: () => [panel],
	};

	return { key: SECTION_KEY, type: types.SECTION, useTitle: title, buildLayout: () => [item] };
}

/**
 * @description Adds Unbound's section at the top of the root settings layout. Other builders' layouts pass
 * through.
 * @param builder The object Discord was about to call `buildLayout()` on.
 * @param section Builds Unbound's section.
 * @returns The layout to render.
 */
export function withUnboundSection(
	builder: LayoutBuilder,
	section: () => LayoutNode,
): LayoutNode[] {
	const layout = builder.buildLayout();

	if (
		builder.key !== ROOT_KEY ||
		!Array.isArray(layout) ||
		layout.some((node) => node?.key === SECTION_KEY)
	) {
		return layout;
	}

	return [section(), ...layout];
}

function isLayoutTypes(value: Partial<LayoutTypes> | undefined): value is LayoutTypes {
	return (['SECTION', 'SIDEBAR_ITEM', 'PANEL', 'CATEGORY', 'CUSTOM'] as const).every(
		(name) => typeof value?.[name] === 'number',
	);
}

/**
 * @description Puts Unbound at the top of Discord's settings the way Vencord adds its own section: a patch makes
 * the settings module hand its root layout builder to Unbound, which adds a section before Discord's first one.
 * Call it before webpack loads, so the patch reaches the settings module.
 * @param options React, how to draw the page and, optionally, where Discord's layout types are.
 * @returns Whether Unbound's section has been added to a layout yet, for the DOM fallback.
 */
export function installSettingsLayout(options: SettingsLayoutOptions): SettingsLayout {
	let active = false;

	function types(): LayoutTypes {
		const found = (
			options.types ?? (() => findByProps('SECTION', 'SIDEBAR_ITEM', 'PANEL', 'CUSTOM'))
		)();

		return isLayoutTypes(found) ? found : { ...FALLBACK_TYPES, ...found };
	}

	function Page(): ReactNode {
		const react = options.react()!;
		const ref = react.useRef<HTMLElement | null>(null);

		react.useEffect(() => (ref.current ? options.mount(ref.current) : undefined), []);

		return react.createElement('div', { ref });
	}

	function Icon(): ReactNode {
		return options.react()!.createElement(
			'svg',
			{
				width: 20,
				height: 20,
				viewBox: '0 0 24 24',
				fill: 'currentColor',
				'aria-hidden': true,
			},
			options.react()!.createElement('path', { d: ICON_PATH }),
		);
	}

	const hook = {
		buildLayout(builder: LayoutBuilder): LayoutNode[] {
			try {
				const layout = withUnboundSection(builder, () =>
					unboundSection(types(), Page, Icon),
				);

				active ||= layout.some((node) => node?.key === SECTION_KEY);

				return layout;
			} catch (error) {
				logger.error("Failed to add Unbound to Discord's settings:", error);

				return builder.buildLayout();
			}
		},
	};

	Object.defineProperty(globalThis, GLOBAL_HOOK, { value: hook, configurable: true });

	// `(\i).buildLayout().map` becomes a call through the hook, which falls back to Discord's own call if the hook is
	// ever missing.
	addCodePatch({
		owner: 'Unbound settings',
		find: LAYOUT_FIND,
		replacements: [
			{
				match: /([\w$]+)\.buildLayout\(\)(?=\.map)/,
				replace: `(globalThis.${GLOBAL_HOOK}?.buildLayout($1)??$1.buildLayout())`,
			},
		],
	});

	return { active: () => active };
}
