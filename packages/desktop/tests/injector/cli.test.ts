import { describe, expect, test } from 'bun:test';

import { appManagementHint, selectInstalls } from '~/injector/cli';
import { installAt } from '~/injector/installs';

const stable = installAt('/Applications', 'stable');
const canary = installAt('/Applications', 'canary');
const ptb = installAt('/Applications', 'ptb');

describe('selectInstalls', () => {
	test('defaults to stable', () => {
		expect(selectInstalls([canary, stable])).toEqual([stable]);
	});

	test('uses the only install when stable is missing', () => {
		expect(selectInstalls([canary])).toEqual([canary]);
	});

	test('asks for a channel when several non-stable installs exist', () => {
		expect(() => selectInstalls([canary, ptb])).toThrow('pick one with --channel');
	});

	test('picks a named channel or all of them', () => {
		expect(selectInstalls([canary, stable], 'canary')).toEqual([canary]);
		expect(selectInstalls([canary, stable], 'all')).toEqual([canary, stable]);
	});

	test('rejects unknown and missing channels', () => {
		expect(() => selectInstalls([stable], 'nightly')).toThrow('Unknown channel nightly');
		expect(() => selectInstalls([stable], 'ptb')).toThrow('Discord ptb is not installed');
		expect(() => selectInstalls([])).toThrow('No Discord install found');
	});
});

describe('appManagementHint', () => {
	test('names the app that needs App Management permission', () => {
		expect(appManagementHint('Unbound Installer')).toContain('turn on Unbound Installer');
		expect(appManagementHint()).toContain('Allow your terminal to modify apps');
	});
});
