import { isJsonObject, parseJsonObject, type JsonObject } from '~/shared/json';

/** One author of an addon. */
export type ManifestAuthor = { name: string; id?: string };

/** The fields of an addon's `manifest.json` the desktop runtime reads. */
export type DesktopManifest = {
	id: string;
	name: string;
	description: string;
	version: string;
	authors: ManifestAuthor[];
	main: string;
	platforms?: JsonObject;
};

const REQUIRED_STRINGS = ['id', 'name', 'description', 'version', 'main'] as const;

// Dots, dashes and underscores between letters and digits, as mobile ids such as `benjii.celestia` use.
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/;

function isAuthor(value: unknown): value is ManifestAuthor {
	return isJsonObject(value) && typeof value.name === 'string';
}

/**
 * @description Checks that an addon id is safe to use as a folder name and a settings key.
 * @param id The id to check.
 * @returns Whether the id is safe.
 */
export function isSafeAddonId(id: string): boolean {
	return SAFE_ID.test(id) && !id.includes('..');
}

/**
 * @description Checks that a manifest's `main` names a file inside the addon's own folder.
 * @param main The `main` value to check.
 * @returns Whether it is a relative path that stays inside the folder.
 */
export function isSafeAddonMain(main: string): boolean {
	if (!main.length || main.includes('\0')) {
		return false;
	}

	if (main.startsWith('/') || main.startsWith('\\') || /^[A-Za-z]:/.test(main)) {
		return false;
	}

	return main.split(/[\\/]/).every((part) => part !== '..' && part !== '');
}

/**
 * @description Parses an addon's manifest.
 * @param text The text of `manifest.json`.
 * @returns The manifest.
 * @throws When the text is not JSON or a required field is missing or unsafe.
 */
export function parseManifest(text: string): DesktopManifest {
	const parsed = parseJsonObject(text, 'Manifest');

	const [id, name, description, version, main] = REQUIRED_STRINGS.map((field) => {
		const value = parsed[field];

		if (typeof value !== 'string' || !value) {
			throw new Error(`Manifest is missing ${field}`);
		}

		return value;
	});

	if (!Array.isArray(parsed.authors) || !parsed.authors.every(isAuthor)) {
		throw new Error('Manifest authors must be a list of { name }');
	}

	if (!isSafeAddonId(id)) {
		throw new Error(`Manifest id ${id} is not a safe addon id`);
	}

	if (!isSafeAddonMain(main)) {
		throw new Error(`Manifest main ${main} must be a path inside the addon folder`);
	}

	if (parsed.platforms !== undefined && !isJsonObject(parsed.platforms)) {
		throw new Error('Manifest platforms must be an object');
	}

	return {
		id,
		name,
		description,
		version,
		authors: parsed.authors,
		main,
		platforms: isJsonObject(parsed.platforms) ? parsed.platforms : undefined,
	};
}

/**
 * @description Says whether a plugin was written for the desktop app. Mobile plugins draw React Native
 * components, so the desktop runtime starts only plugins whose manifest lists `platforms.desktop`.
 * @param manifest The plugin's manifest.
 * @returns Whether the plugin declares desktop support.
 */
export function supportsDesktop(manifest: DesktopManifest): boolean {
	return Boolean(manifest.platforms && 'desktop' in manifest.platforms);
}
