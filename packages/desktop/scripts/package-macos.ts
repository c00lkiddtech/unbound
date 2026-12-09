import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import {
	APP_NAME,
	ARCHITECTURES,
	assembleApp,
	RELEASE_DMG,
	RELEASE_ZIP,
	type Architecture,
} from '~/installer/bundle';
import { parseJsonObject } from '~/shared/json';

// Builds Unbound Installer.app, its DMG, and a zip holding only the DMG for the desktop release workflow.
// `--app-only` stops after the app, so its layout can be checked off macOS.

const root = join(import.meta.dir, '..');
const out = join(root, 'release');
const work = join(out, 'work');
const appOnly = process.argv.includes('--app-only');

function run(command: string[]): void {
	const result = Bun.spawnSync(command, { cwd: root, stdout: 'inherit', stderr: 'inherit' });

	if (result.exitCode !== 0) {
		throw new Error(`${command.join(' ')} exited with ${result.exitCode}`);
	}
}

function readVersion(): string {
	const manifest = parseJsonObject(
		readFileSync(join(root, 'package.json'), 'utf8'),
		'package.json',
	);

	if (typeof manifest.version !== 'string') {
		throw new Error('package.json has no version');
	}

	return manifest.version;
}

function compileInjector(architecture: Architecture): string {
	const outfile = join(work, `unbound-desktop-${architecture}`);

	run([
		'bun',
		'build',
		'src/injector/cli.ts',
		'--compile',
		'--minify',
		`--target=${ARCHITECTURES[architecture]}`,
		`--outfile=${outfile}`,
	]);

	return outfile;
}

// The installer window, built for both chips into one executable. Off macOS there is no Swift toolchain with
// SwiftUI, so `--app-only` builds there fall back to the AppleScript launcher.
function compileWindow(): string {
	const source = join(root, 'src', 'installer', 'gui', 'UnboundInstaller.swift');
	const slices = (['arm64', 'x86_64'] as const).map((architecture) => {
		const outfile = join(work, `window-${architecture}`);

		run([
			'xcrun',
			'swiftc',
			'-parse-as-library',
			'-O',
			'-target',
			`${architecture}-apple-macos11`,
			'-o',
			outfile,
			source,
		]);

		return outfile;
	});
	const universal = join(work, 'unbound-installer');

	run(['lipo', '-create', ...slices, '-output', universal]);

	return universal;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
run(['bun', 'scripts/build.ts']);

const injectors: Record<Architecture, string> = {
	arm64: compileInjector('arm64'),
	x64: compileInjector('x64'),
};
const stage = join(work, 'dmg');
const app = join(stage, `${APP_NAME}.app`);

assembleApp({
	app,
	version: readVersion(),
	injectors,
	dist: join(root, 'dist'),
	launcher:
		process.platform === 'darwin'
			? compileWindow()
			: join(root, 'src', 'installer', 'launcher.sh'),
	icon: join(root, '..', '..', 'assets', 'logo.png'),
});

console.log(`Assembled ${app}`);

if (appOnly) {
	process.exit(0);
}

if (process.platform !== 'darwin') {
	throw new Error(
		'Building the DMG needs macOS (hdiutil and codesign); pass --app-only to stop after the app',
	);
}

// Ad-hoc signatures: Apple Silicon refuses to run unsigned code, and the bundle's seal covers the launcher.
for (const architecture of Object.keys(injectors)) {
	run([
		'codesign',
		'--force',
		'--sign',
		'-',
		join(app, 'Contents', 'MacOS', `unbound-desktop-${architecture}`),
	]);
}

run(['codesign', '--force', '--sign', '-', app]);
run(['codesign', '--verify', '--deep', '--strict', app]);

const dmg = join(work, RELEASE_DMG);

run([
	'hdiutil',
	'create',
	'-volname',
	APP_NAME,
	'-srcfolder',
	stage,
	'-ov',
	'-format',
	'UDZO',
	dmg,
]);
run(['hdiutil', 'verify', dmg]);

// -j keeps only the file name, so the zip holds the DMG and nothing else.
run(['zip', '-j', '-X', '-q', join(out, RELEASE_ZIP), dmg]);

console.log(`Packaged ${join(out, RELEASE_ZIP)}`);
