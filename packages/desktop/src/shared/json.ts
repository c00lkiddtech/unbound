/** A value JSON can hold. Settings, manifests and theme bundles are all read as JSON. */
export type Json = string | number | boolean | null | Json[] | JsonObject;

/** A JSON object. */
export type JsonObject = { [key: string]: Json };

/**
 * @description Says whether a parsed JSON value is an object, not an array or a primitive.
 * @param value The value.
 * @returns Whether it is a JSON object.
 */
export function isJsonObject(value: unknown): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @description Parses text that must hold a JSON object.
 * @param text The text.
 * @param what Names the file in the error.
 * @returns The object.
 * @throws When the text is not JSON or not an object.
 */
export function parseJsonObject(text: string, what: string): JsonObject {
	const parsed: unknown = JSON.parse(text);

	if (!isJsonObject(parsed)) {
		throw new Error(`${what} must be a JSON object`);
	}

	return parsed;
}
