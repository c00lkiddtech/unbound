import { rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const outdir = join(root, 'dist');

type Target = { entry: string; name: string; target: 'node' | 'browser'; format: 'cjs' | 'iife' };

// Bun bakes `__dirname` in as the source folder, so the Node bundles capture the real one before anything runs.
const NODE_BANNER = 'var __unboundRuntimeDir = __dirname;';

// main and preload run in Electron's Node with Discord's own `electron`; the renderer runs in the page.
const TARGETS: Target[] = [
	{ entry: 'src/main/index.ts', name: 'main.js', target: 'node', format: 'cjs' },
	{ entry: 'src/preload/index.ts', name: 'preload.js', target: 'node', format: 'cjs' },
	{ entry: 'src/renderer/index.ts', name: 'renderer.js', target: 'browser', format: 'iife' },
];

const dev = process.argv.includes('--dev');

rmSync(outdir, { recursive: true, force: true });

for (const { entry, name, target, format } of TARGETS) {
	const result = await Bun.build({
		entrypoints: [join(root, entry)],
		outdir,
		naming: name,
		target,
		format,
		external: ['electron'],
		banner: target === 'node' ? NODE_BANNER : undefined,
		minify: !dev,
		sourcemap: dev ? 'inline' : 'none',
		define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') },
	});

	if (!result.success) {
		for (const log of result.logs) console.error(log);

		process.exit(1);
	}

	console.log(`Built dist/${name}`);
}
