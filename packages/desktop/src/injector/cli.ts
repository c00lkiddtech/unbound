#!/usr/bin/env bun
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';

import {
	CHANNELS,
	defaultRoots,
	injectedRuntime,
	injectionState,
	installFromApp,
	scanInstalls,
	supportBase,
	type DiscordChannel,
	type DiscordInstall,
	type InjectionState,
} from '~/injector/installs';
import { isRunning, launch, quit } from '~/injector/process';
import { dataPaths, resolveDataRoot } from '~/shared/paths';
import { inject, uninject } from '~/injector/inject';

const USAGE = `Usage: unbound-desktop <command> [options]

Commands:
  inject     Inject Unbound into Discord, or update an injected Discord with the current build
  repair     Inject again after a Discord update replaced Unbound
  uninject   Restore stock Discord
  status     Show every Discord install and whether Unbound is in it

Options:
  -c, --channel <name>  stable, ptb, canary, development or all (default: stable, else the only install)
      --app <bundle>    Act on this Discord .app only, instead of searching (repeatable)
      --apps <folder>   Also look for Discord in this folder (repeatable)
      --json            Print \`status\` as JSON, for the installer app
      --dist <folder>   The build to inject (default: this package's dist/)
      --no-restart      Leave Discord closed instead of quitting and reopening it
  -h, --help            Show this help`;

/**
 * @description Explains how to let this program change Discord.app when macOS blocks it.
 * @param host The app running the injector: `UNBOUND_HOST_APP` from the installer, else the terminal.
 * @returns The message.
 */
export function appManagementHint(host = 'your terminal'): string {
	return [
		`macOS blocked the change to Discord.app. Allow ${host} to modify apps:`,
		`System Settings > Privacy & Security > App Management, turn on ${host}, then try again.`,
	].join('\n');
}

/**
 * @description Explains how to let this program read Discord's folder when macOS blocks it.
 * @param host The app running the injector: `UNBOUND_HOST_APP` from the installer, else the terminal.
 * @returns The message.
 */
export function fullDiskAccessHint(host = 'your terminal'): string {
	return [
		`macOS blocked ${host} from reading Discord's folder in ~/Library/Application Support.`,
		`System Settings > Privacy & Security > Full Disk Access, turn on ${host}, then try again.`,
	].join('\n');
}

type Options = {
	channel?: string;
	app: string[];
	apps: string[];
	json: boolean;
	dist: string;
	restart: boolean;
};

function isChannel(value: string): value is DiscordChannel {
	return CHANNELS.some((channel) => channel === value);
}

/**
 * @description Picks the installs a command acts on.
 * @param installs Every install found.
 * @param channel The `--channel` value, if any.
 * @returns The installs to act on.
 * @throws When the channel is unknown, not installed, or more than one install leaves the choice open.
 */
export function selectInstalls(installs: DiscordInstall[], channel?: string): DiscordInstall[] {
	if (!installs.length) {
		throw new Error(
			'No Discord install found. Install Discord, open it once so it finishes setting up, then try again.',
		);
	}

	if (channel === 'all') {
		return installs;
	}

	if (channel !== undefined) {
		if (!isChannel(channel)) {
			throw new Error(`Unknown channel ${channel}; use ${CHANNELS.join(', ')} or all`);
		}

		const match = installs.find((install) => install.channel === channel);

		if (!match) {
			throw new Error(`Discord ${channel} is not installed`);
		}

		return [match];
	}

	const stable = installs.find((install) => install.channel === 'stable');

	if (stable) {
		return [stable];
	}

	if (installs.length === 1) {
		return installs;
	}

	throw new Error(
		`Found ${installs.map((install) => install.channel).join(', ')}; pick one with --channel`,
	);
}

function isPermissionError(cause: unknown): boolean {
	const code = cause instanceof Error ? Reflect.get(cause, 'code') : undefined;

	return code === 'EPERM' || code === 'EACCES';
}

async function withDiscordClosed(
	install: DiscordInstall,
	restart: boolean,
	work: () => void,
): Promise<void> {
	const canControl = process.platform === 'darwin';
	const wasRunning = canControl && isRunning(install);

	if (wasRunning) {
		console.log(`Quitting ${install.processName}...`);
		await quit(install);
	}

	work();

	if (!(canControl && restart && wasRunning)) {
		return;
	}

	console.log(`Opening ${install.processName}...`);
	launch(install);
}

function printStatus(installs: DiscordInstall[], denied: string[]): void {
	if (!installs.length) {
		console.log('No Discord install found.');

		if (denied.length) {
			console.log(fullDiskAccessHint(process.env.UNBOUND_HOST_APP));
		}

		return;
	}

	for (const install of installs) {
		const state = injectionState(install);
		const runtime = state === 'injected' ? injectedRuntime(install) : undefined;

		console.log(`${install.channel.padEnd(12)}${state.padEnd(10)}${install.app}`);

		if (runtime) {
			console.log(`${''.padEnd(22)}runtime: ${runtime}`);
		}

		if (state === 'stale') {
			console.log(`${''.padEnd(22)}Discord updated; run \`repair\``);
		}

		if (state === 'foreign') {
			console.log(
				`${''.padEnd(22)}patched by another mod; uninstall it with that mod's installer first`,
			);
		}
	}
}

/** One install in `status --json`. */
export type StatusEntry = {
	channel: DiscordChannel;
	app: string;
	opener: string;
	state: InjectionState;
	runtime: string | null;
};

/** What `status --json` prints. */
export type StatusReport = {
	/** Where injecting copies Unbound's runtime. */
	runtime: string;
	installs: StatusEntry[];
	/** Discord folders macOS refused to let this program read. */
	denied: string[];
	/** What to do about {@link StatusReport.denied} when it hid every install, else `null`. */
	hint: string | null;
};

/**
 * @description Builds the report `status --json` prints, which the installer app reads.
 * @param installs The installs found.
 * @param denied The folders macOS refused to let this program read.
 * @param runtime Where injecting copies Unbound's runtime.
 * @param host The app running the injector, named in the Full Disk Access hint.
 * @returns The report.
 */
export function statusReport(
	installs: DiscordInstall[],
	denied: string[],
	runtime: string,
	host?: string,
): StatusReport {
	return {
		runtime,
		installs: installs.map((install) => {
			const state = injectionState(install);

			return {
				channel: install.channel,
				app: install.app,
				opener: install.opener,
				state,
				runtime: (state === 'injected' ? injectedRuntime(install) : undefined) ?? null,
			};
		}),
		denied,
		hint: !installs.length && denied.length ? fullDiskAccessHint(host) : null,
	};
}

async function run(command: string | undefined, options: Options): Promise<void> {
	const home = homedir();
	const roots = [...options.apps, ...defaultRoots(home)];
	const { installs, denied } = options.app.length
		? { installs: options.app.map((app) => installFromApp(app, roots)), denied: [] }
		: scanInstalls(roots, supportBase(home));
	const paths = dataPaths(resolveDataRoot(home, process.platform, process.env));

	if (command === 'status') {
		if (options.json) {
			console.log(
				JSON.stringify(
					statusReport(installs, denied, paths.runtime, process.env.UNBOUND_HOST_APP),
				),
			);
		} else {
			printStatus(installs, denied);
		}

		return;
	}

	if (!installs.length && denied.length) {
		throw new Error(fullDiskAccessHint(process.env.UNBOUND_HOST_APP));
	}

	if (command !== 'inject' && command !== 'repair' && command !== 'uninject') {
		console.log(USAGE);
		process.exitCode = command === undefined ? 0 : 1;

		return;
	}

	const selected = options.app.length ? installs : selectInstalls(installs, options.channel);

	for (const install of selected) {
		await withDiscordClosed(install, options.restart, () => {
			if (command === 'uninject') {
				console.log(`${install.processName}: ${uninject(install)}`);

				return;
			}

			const result = inject(install, { dist: options.dist, runtime: paths.runtime });

			console.log(`${install.processName}: ${result} (runtime in ${paths.runtime})`);
		});
	}
}

async function main(): Promise<void> {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			channel: { type: 'string', short: 'c' },
			app: { type: 'string', multiple: true, default: [] },
			apps: { type: 'string', multiple: true, default: [] },
			json: { type: 'boolean', default: false },
			dist: { type: 'string' },
			'no-restart': { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
		},
	});

	if (values.help) {
		console.log(USAGE);

		return;
	}

	try {
		await run(positionals[0], {
			channel: values.channel,
			app: (values.app ?? []).map((bundle) => resolve(bundle)),
			apps: (values.apps ?? []).map((folder) => resolve(folder)),
			json: Boolean(values.json),
			dist: resolve(values.dist ?? join(import.meta.dir, '..', '..', 'dist')),
			restart: !values['no-restart'],
		});
	} catch (error) {
		console.error(
			isPermissionError(error)
				? appManagementHint(process.env.UNBOUND_HOST_APP)
				: error instanceof Error
					? error.message
					: error,
		);
		process.exitCode = 1;
	}
}

if (import.meta.main) {
	await main();
}
