import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { beforeAll, describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { injectionState, type DiscordInstall } from '~/injector/installs';
import { dataPaths, resolveDataRoot } from '~/shared/paths';
import { assembleApp } from '~/installer/bundle';

import { createFakeDiscord, createFakeDist, createLauncherDiscord } from '../helpers/fake-discord';

const PACKAGE = join(import.meta.dir, '..', '..');

// Stands in for macOS's osascript: answers each "choose from list" with the next line of $STUB_ANSWERS and
// records every dialog's text in $STUB_LOG.
const OSASCRIPT_STUB = `#!/bin/bash
script="$(cat)"
shift
if [[ "$script" == *"choose from list"* ]]; then
	answer="$(head -n 1 "$STUB_ANSWERS")"
	tail -n +2 "$STUB_ANSWERS" > "$STUB_ANSWERS.next" && mv "$STUB_ANSWERS.next" "$STUB_ANSWERS"
	printf 'choose|%s\\n' "$2" >> "$STUB_LOG"
	printf '%s\\n' "$answer"
else
	printf 'dialog|%s\\n' "$2" >> "$STUB_LOG"
fi
`;

type Run = { code: number; log: string };

let injector: string;

beforeAll(() => {
	const work = mkdtempSync(join(tmpdir(), 'unbound-injector-'));

	injector = join(work, 'unbound-desktop');

	const build = Bun.spawnSync(
		['bun', 'build', 'src/injector/cli.ts', '--compile', `--outfile=${injector}`],
		{
			cwd: PACKAGE,
		},
	);

	expect(build.exitCode).toBe(0);
}, 60_000);

// Stable uses Discord's new launcher layout; other channels the older bundle in Applications.
function setup(channels: DiscordInstall['channel'][]) {
	const home = mkdtempSync(join(tmpdir(), 'unbound-home-'));
	const applications = join(home, 'Applications');
	const app = join(home, 'Unbound Installer.app');
	const stubs = join(home, 'stubs');

	mkdirSync(applications);
	mkdirSync(stubs);
	writeFileSync(join(stubs, 'osascript'), OSASCRIPT_STUB);
	chmodSync(join(stubs, 'osascript'), 0o755);

	const installs = channels.map((channel) =>
		channel === 'stable'
			? createLauncherDiscord(home, channel).installs[0]
			: createFakeDiscord(channel, applications).install,
	);
	// The launcher runs the x64 injector on any machine that is not arm64, so the host build stands in for it.
	const executable = assembleApp({
		app,
		version: '0.1.0',
		injectors: { arm64: injector, x64: injector },
		dist: createFakeDist(),
		launcher: join(PACKAGE, 'src', 'installer', 'launcher.sh'),
		icon: join(PACKAGE, '..', '..', 'assets', 'logo.png'),
	});

	function run(answers: string[]): Run {
		const answerFile = join(home, 'answers');
		const logFile = join(home, 'log');

		writeFileSync(answerFile, answers.map((answer) => `${answer}\n`).join(''));
		writeFileSync(logFile, '');

		const result = Bun.spawnSync(['bash', executable], {
			env: {
				PATH: `${stubs}:${process.env.PATH}`,
				HOME: home,
				STUB_ANSWERS: answerFile,
				STUB_LOG: logFile,
			},
		});

		return { code: result.exitCode, log: readFileSync(logFile, 'utf8') };
	}

	return { home, installs, run };
}

describe('Unbound Installer launcher', () => {
	test('installs into the only Discord and says how to open settings', () => {
		const { home, installs, run } = setup(['stable']);
		const result = run(['Install or update Unbound']);

		expect(result.code).toBe(0);
		expect(result.log).toContain('choose|Discord stable: not installed');
		expect(result.log).toContain('dialog|Unbound is installed. In Discord, press Cmd+Shift+U');
		expect(injectionState(installs[0])).toBe('injected');
		expect(installs[0].app).toContain(join('Application Support', 'discord', 'app-'));
		expect(
			existsSync(
				join(dataPaths(resolveDataRoot(home, process.platform)).runtime, 'renderer.js'),
			),
		).toBe(true);
	});

	test('asks which Discord when there are several, then uninstalls from all of them', () => {
		const { installs, run } = setup(['stable', 'canary']);

		expect(run(['Install or update Unbound', 'All of them']).code).toBe(0);
		expect(installs.map(injectionState)).toEqual(['injected', 'injected']);

		const result = run(['Uninstall Unbound', 'All of them']);

		expect(result.code).toBe(0);
		expect(result.log).toContain('choose|Which Discord?');
		expect(result.log).toContain('Discord stable: Unbound installed');
		expect(result.log).toContain('dialog|Unbound is removed');
		expect(installs.map(injectionState)).toEqual(['clean', 'clean']);
	});

	test('does nothing when the person cancels', () => {
		const { installs, run } = setup(['stable']);

		expect(run(['']).code).toBe(0);
		expect(injectionState(installs[0])).toBe('clean');
	});

	test('explains when Discord is missing', () => {
		const { run } = setup([]);
		const result = run([]);

		expect(result.code).toBe(1);
		expect(result.log).toContain('dialog|Unbound Installer could not find Discord.');
		expect(result.log).toContain('open it once so it finishes setting up');
	});
});
