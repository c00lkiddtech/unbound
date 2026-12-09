import { spawnSync } from 'node:child_process';

import type { DiscordInstall } from '~/injector/installs';

const QUIT_TIMEOUT_MS = 10_000;
const POLL_MS = 250;

/**
 * @description Says whether a Discord install is running.
 * @param install The install to check.
 * @returns Whether a process with its name is running.
 */
export function isRunning(install: DiscordInstall): boolean {
	return spawnSync('pgrep', ['-x', install.processName]).status === 0;
}

/**
 * @description Asks Discord to quit, as Cmd+Q would, and force-quits it if it is still running after ten seconds.
 * @param install The install to quit.
 */
export async function quit(install: DiscordInstall): Promise<void> {
	spawnSync('osascript', ['-e', `quit app ${JSON.stringify(install.processName)}`]);

	const deadline = Date.now() + QUIT_TIMEOUT_MS;

	while (isRunning(install) && Date.now() < deadline) {
		await Bun.sleep(POLL_MS);
	}

	if (isRunning(install)) {
		spawnSync('pkill', ['-x', install.processName]);
	}
}

/**
 * @description Opens a Discord install, through Discord's launcher when it has one so updates still run.
 * @param install The install to open.
 */
export function launch(install: DiscordInstall): void {
	spawnSync('open', [install.opener]);
}
