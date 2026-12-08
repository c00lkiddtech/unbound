import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
	cssVariable,
	parseThemeBundle,
	resolveColor,
	themeBundleToCss,
	themeCss,
	withOpacity,
} from '~/renderer/themes/css';

describe('theme conversion', () => {
	test('names variables the way Discord desktop does', () => {
		expect(cssVariable('BACKGROUND_BASE_LOW')).toBe('--background-base-low');
		expect(cssVariable('BRAND_500')).toBe('--brand-500');
	});

	test('applies opacity', () => {
		expect(withOpacity('#ff0000', 0.5)).toBe('#ff000080');
		expect(withOpacity('#ff0000aa', 1)).toBe('#ff0000ff');
		expect(withOpacity('var(--x)', 0.25)).toBe('color-mix(in srgb, var(--x) 25%, transparent)');
	});

	test('resolves raw references through the theme, then Discord', () => {
		const bundle = parseThemeBundle(
			JSON.stringify({ semantic: {}, raw: { BRAND_500: '#123456' } }),
		);

		expect(resolveColor(bundle, { type: 'raw', value: 'BRAND_500' })).toBe('#123456');
		expect(resolveColor(bundle, { type: 'raw', value: 'PRIMARY_600' })).toBe(
			'var(--primary-600)',
		);
		expect(
			resolveColor(bundle, { type: 'color', value: 'red; } body { display: none' }),
		).toBeUndefined();
	});

	test('drops unsafe values and backgrounds', () => {
		const bundle = parseThemeBundle(
			JSON.stringify({
				type: 'dark',
				background: { url: 'javascript:alert(1)' },
				semantic: {
					TEXT_DEFAULT: { type: 'color', value: '#fff' },
					BAD: { type: 'color', value: '}' },
				},
				raw: { EVIL: 'red;}' },
			}),
		);
		const css = themeBundleToCss(bundle);

		expect(bundle.background).toBeUndefined();
		expect(css).toContain('--text-default: #fff !important;');
		expect(css).not.toContain('--bad');
		expect(css).not.toContain('--evil');
		expect(css).toContain('color-scheme: dark;');
	});

	test('converts a real mobile theme from the repository', () => {
		const path = join(
			import.meta.dir,
			'..',
			'..',
			'..',
			'..',
			'themes',
			'celestia',
			'bundle.json',
		);
		const css = themeCss('bundle.json', readFileSync(path, 'utf8'));

		expect(css).toContain('--background-base-low: #140e1d !important;');
		expect(css).toContain('body::before');
		expect(css).toContain('celestia.jpg');
	});

	test('passes CSS themes through', () => {
		expect(themeCss('theme.css', 'a { color: red; }')).toBe('a { color: red; }');
	});
});
