import { isJsonObject, parseJsonObject, type Json } from '~/shared/json';

/** One semantic colour in a mobile theme bundle: a literal colour, or a reference to a raw colour. */
export type ThemeColor = { type: 'color' | 'raw'; value: string; opacity?: number };

export type ThemeBackground = { url: string; blur?: number; opacity?: number };

/** A mobile theme's `bundle.json`, which the desktop runtime turns into CSS variables. */
export type ThemeBundle = {
	type?: 'light' | 'dark' | 'darker' | 'midnight';
	background?: ThemeBackground;
	semantic: Record<string, ThemeColor>;
	raw: Record<string, string>;
};

const THEME_TYPES = ['light', 'dark', 'darker', 'midnight'] as const;

// Every element Discord defines its colour variables on, so the theme's values win wherever they are read.
const SELECTOR = ':root, .theme-light, .theme-dark, .theme-darker, .theme-midnight';

/**
 * @description Says whether a value can sit in a CSS declaration without ending it or opening a new rule.
 * @param value The value.
 * @returns Whether it is safe.
 */
export function isSafeCssValue(value: string): boolean {
	return value.length > 0 && !/[;{}<>\\]/.test(value) && !value.includes('/*');
}

/**
 * @description Names the CSS variable for one of Discord's colour tokens: `BACKGROUND_BASE_LOW` becomes
 * `--background-base-low`, the name Discord's desktop stylesheet reads.
 * @param token The token, as mobile themes write it.
 * @returns The variable name.
 */
export function cssVariable(token: string): string {
	return `--${token.toLowerCase().replace(/_/g, '-')}`;
}

/**
 * @description Applies a 0 to 1 opacity to a colour: rewrites a `#rrggbb` or `#rrggbbaa` colour's alpha, and
 * mixes anything else with transparent.
 * @param color The colour.
 * @param opacity The opacity, clamped to 0 to 1.
 * @returns The colour at that opacity.
 */
export function withOpacity(color: string, opacity: number): string {
	const clamped = Math.min(Math.max(opacity, 0), 1);
	const alpha = Math.round(clamped * 255)
		.toString(16)
		.padStart(2, '0');

	if (/^#[0-9a-f]{6}$/i.test(color)) {
		return color + alpha;
	}

	if (/^#[0-9a-f]{8}$/i.test(color)) {
		return color.slice(0, 7) + alpha;
	}

	return `color-mix(in srgb, ${color} ${Math.round(clamped * 100)}%, transparent)`;
}

/**
 * @description Resolves one semantic colour: a raw reference uses the theme's own raw colour, else Discord's
 * raw variable.
 * @param bundle The theme.
 * @param color The semantic entry.
 * @returns The CSS value, or `undefined` when it is unsafe.
 */
export function resolveColor(bundle: ThemeBundle, color: ThemeColor): string | undefined {
	const base =
		color.type === 'raw'
			? (bundle.raw[color.value] ?? `var(${cssVariable(color.value)})`)
			: color.value;

	if (!isSafeCssValue(base)) return;

	return color.opacity === undefined ? base : withOpacity(base, color.opacity);
}

function parseColor(value: Json | undefined): ThemeColor | undefined {
	if (!isJsonObject(value) || typeof value.value !== 'string') return;

	if (value.type !== 'color' && value.type !== 'raw') return;

	return {
		type: value.type,
		value: value.value,
		opacity: typeof value.opacity === 'number' ? value.opacity : undefined,
	};
}

// Backslashes and control characters could end the CSS string the URL is written into.
function hasUnsafeUrlCharacter(url: string): boolean {
	for (let index = 0; index < url.length; index++) {
		const code = url.charCodeAt(index);

		if (code < 0x20 || code === 0x5c) {
			return true;
		}
	}

	return false;
}

function parseBackground(value: Json | undefined): ThemeBackground | undefined {
	if (!isJsonObject(value) || typeof value.url !== 'string') return;

	if (!/^(https?:|data:image\/)/i.test(value.url) || hasUnsafeUrlCharacter(value.url)) {
		return;
	}

	return {
		url: value.url,
		blur: typeof value.blur === 'number' ? value.blur : undefined,
		opacity: typeof value.opacity === 'number' ? value.opacity : undefined,
	};
}

/**
 * @description Parses a mobile theme's `bundle.json`, dropping entries it cannot use.
 * @param text The bundle's text.
 * @returns The theme.
 * @throws When the text is not a JSON object.
 */
export function parseThemeBundle(text: string): ThemeBundle {
	const parsed = parseJsonObject(text, 'Theme bundle');

	const semantic: Record<string, ThemeColor> = {};
	const raw: Record<string, string> = {};

	for (const [token, value] of Object.entries(
		isJsonObject(parsed.semantic) ? parsed.semantic : {},
	)) {
		const color = parseColor(value);

		if (color) {
			semantic[token] = color;
		}
	}

	for (const [token, value] of Object.entries(isJsonObject(parsed.raw) ? parsed.raw : {})) {
		if (typeof value === 'string' && isSafeCssValue(value)) {
			raw[token] = value;
		}
	}

	return {
		type: THEME_TYPES.find((type) => type === parsed.type),
		background: parseBackground(parsed.background),
		semantic,
		raw,
	};
}

function backgroundCss({ url, blur = 0, opacity = 1 }: ThemeBackground): string {
	return [
		'#app-mount { background: transparent !important; }',
		'body::before {',
		'\tcontent: "";',
		'\tposition: fixed;',
		'\tinset: 0;',
		'\tz-index: -1;',
		'\tpointer-events: none;',
		`\tbackground: url(${JSON.stringify(url)}) center / cover no-repeat;`,
		`\topacity: ${Math.min(Math.max(opacity, 0), 1)};`,
		`\tfilter: blur(${Math.max(blur, 0)}px);`,
		'}',
	].join('\n');
}

/**
 * @description Turns a mobile theme into a desktop stylesheet: raw colours and semantic colours become
 * Discord's CSS variables, and the background image sits behind the app.
 * @param bundle The theme.
 * @returns The stylesheet.
 */
export function themeBundleToCss(bundle: ThemeBundle): string {
	const declarations: string[] = [];

	if (bundle.type) {
		declarations.push(`\tcolor-scheme: ${bundle.type === 'light' ? 'light' : 'dark'};`);
	}

	for (const [token, value] of Object.entries(bundle.raw)) {
		declarations.push(`\t${cssVariable(token)}: ${value} !important;`);
	}

	for (const [token, color] of Object.entries(bundle.semantic)) {
		const value = resolveColor(bundle, color);

		if (value) {
			declarations.push(`\t${cssVariable(token)}: ${value} !important;`);
		}
	}

	const rules = [`${SELECTOR} {\n${declarations.join('\n')}\n}`];

	if (bundle.background) {
		rules.push(backgroundCss(bundle.background));
	}

	return `${rules.join('\n\n')}\n`;
}

/**
 * @description Builds a theme's stylesheet from its `main` file: CSS is used as written, a mobile `bundle.json`
 * is converted.
 * @param main The manifest's `main`.
 * @param source The file's text.
 * @returns The stylesheet.
 */
export function themeCss(main: string, source: string): string {
	return main.toLowerCase().endsWith('.css')
		? source
		: themeBundleToCss(parseThemeBundle(source));
}
