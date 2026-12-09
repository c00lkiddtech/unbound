import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	appManagementHint,
	fullDiskAccessHint,
	selectInstalls,
	statusReport,
} from '~/injector/cli';
import { installAt, installFromApp } from '~/injector/installs';
import { inject } from '~/injector/inject';

import { createFakeDiscord, createFakeDist, createLauncherDiscord } from '../helpers/fake-discord';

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

describe('statusReport', () => {
	test('lists each install with its state and injected runtime', () => {
		const clean = createFakeDiscord('stable').install;
		const injected = createFakeDiscord('canary').install;
		const runtime = join(mkdtempSync(join(tmpdir(), 'unbound-data-')), 'desktop');

		inject(injected, { dist: createFakeDist(), runtime });

		const report = statusReport([clean, injected], [], runtime);

		expect(report.runtime).toBe(runtime);
		expect(report.hint).toBeNull();
		expect(report.installs).toEqual([
			{ channel: 'stable', app: clean.app, opener: clean.app, state: 'clean', runtime: null },
			{
				channel: 'canary',
				app: injected.app,
				opener: injected.app,
				state: 'injected',
				runtime,
			},
		]);
		expect(JSON.parse(JSON.stringify(report))).toEqual(report);
	});

	test('explains Full Disk Access when refused folders hid every install', () => {
		const report = statusReport(
			[],
			['/Users/me/Library/Application Support/discord'],
			'/r',
			'Unbound Installer',
		);

		expect(report.hint).toBe(fullDiskAccessHint('Unbound Installer'));
		expect(report.hint).toContain('Full Disk Access, turn on Unbound Installer');
	});
});

describe('installFromApp', () => {
	test('reads the channel from the bundle name', () => {
		const { install } = createFakeDiscord('ptb');

		expect(installFromApp(install.app, [])).toEqual(install);
	});

	test('reopens a launcher install through its launcher', () => {
		const home = mkdtempSync(join(tmpdir(), 'unbound-home-'));
		const { launcher, installs } = createLauncherDiscord(home);

		expect(installFromApp(installs[0].app, [join(home, 'Applications')]).opener).toBe(launcher);
	});

	test('refuses a bundle that is not Discord', () => {
		const home = mkdtempSync(join(tmpdir(), 'unbound-home-'));
		const { launcher } = createLauncherDiscord(home);

		expect(() => installFromApp(launcher, [])).toThrow('is not a Discord app');
	});
});
