import { closeSync, openSync, readSync } from 'node:fs';

import { isJsonObject, parseJsonObject, type Json, type JsonObject } from '~/shared/json';

type AsarFile = { size: number; offset: string; unpacked: boolean };

function readAt(fd: number, position: number, length: number): Buffer {
	const buffer = Buffer.alloc(length);
	const read = readSync(fd, buffer, 0, length, position);

	if (read !== length) {
		throw new Error(`Expected ${length} bytes at ${position}, read ${read}`);
	}

	return buffer;
}

// A folder in the index is `{ files: { [name]: entry } }`.
function childrenOf(entry: Json | undefined): JsonObject | undefined {
	return isJsonObject(entry) && isJsonObject(entry.files) ? entry.files : undefined;
}

// A file in the index is `{ size, offset }`, with `unpacked: true` when it lives beside the archive.
function fileOf(entry: Json | undefined): AsarFile | undefined {
	if (
		!isJsonObject(entry) ||
		typeof entry.size !== 'number' ||
		typeof entry.offset !== 'string'
	) {
		return undefined;
	}

	return { size: entry.size, offset: entry.offset, unpacked: entry.unpacked === true };
}

/**
 * @description Reads one file out of an asar archive without Electron, which the injector needs to copy
 * Discord's `package.json` fields into its shim. The archive starts with two Chromium pickles: the first
 * holds the header pickle's size, the second a length-prefixed JSON index of every file's offset and size.
 * @param archive The archive's path.
 * @param path The file's path inside the archive, with `/` separators.
 * @returns The file's bytes.
 * @throws When the archive is malformed, the file is missing or it is stored unpacked.
 */
export function readAsarFile(archive: string, path: string): Buffer {
	const fd = openSync(archive, 'r');

	try {
		const headerPickleSize = readAt(fd, 4, 4).readUInt32LE(0);
		const jsonLength = readAt(fd, 12, 4).readUInt32LE(0);
		let entry: Json | undefined = parseJsonObject(
			readAt(fd, 16, jsonLength).toString('utf8'),
			'The asar index',
		);

		for (const part of path.split('/')) {
			entry = childrenOf(entry)?.[part];
		}

		const file = fileOf(entry);

		if (!file) {
			throw new Error(`${path} is not a file in ${archive}`);
		}

		if (file.unpacked) {
			throw new Error(`${path} is stored unpacked beside ${archive}`);
		}

		return readAt(fd, 8 + headerPickleSize + Number(file.offset), file.size);
	} finally {
		closeSync(fd);
	}
}
