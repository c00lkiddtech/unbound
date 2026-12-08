// Declared by the build's banner in main.js and preload.js.
declare const __unboundRuntimeDir: string;

/**
 * @description Gets the folder the running bundle was loaded from. Bun replaces `__dirname` with the source
 * folder at build time, so `scripts/build.ts` captures the real one in a banner.
 * @returns The runtime folder holding `main.js`, `preload.js` and `renderer.js`.
 */
export function runtimeDir(): string {
	return __unboundRuntimeDir;
}
