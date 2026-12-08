import type { HeadersReceivedListener, HeadersReceivedResponse, WebRequest } from 'electron';

const CSP_HEADERS = new Set(['content-security-policy', 'content-security-policy-report-only']);

/**
 * @description Removes the Content-Security-Policy headers from a response, so themes can load remote images
 * and fonts and plugins can be evaluated.
 * @param headers The response headers.
 * @returns A copy without the CSP headers, or `undefined` when there were none to copy.
 */
export function withoutCsp(
	headers: Record<string, string[]> | undefined,
): Record<string, string[]> | undefined {
	if (!headers) return;

	const kept: Record<string, string[]> = {};

	for (const [name, value] of Object.entries(headers)) {
		if (!CSP_HEADERS.has(name.toLowerCase())) {
			kept[name] = value;
		}
	}

	return kept;
}

/**
 * @description Builds a matcher for Chromium URL match patterns such as `*://*.discord.com/*` and `<all_urls>`.
 * @param patterns The patterns from a webRequest filter.
 * @returns Whether a URL matches any of them; every URL matches when there are none.
 */
export function urlMatcher(patterns: string[] | undefined): (url: string) => boolean {
	if (!patterns?.length || patterns.includes('<all_urls>')) {
		return () => true;
	}

	const expressions = patterns.map((pattern) => {
		const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');

		return new RegExp(`^${escaped}$`);
	});

	return (url) => expressions.some((expression) => expression.test(url));
}

/**
 * @description Strips CSP from every response while keeping Discord's own `onHeadersReceived` listener working.
 * A session holds one such listener, so Unbound installs its own and wraps `onHeadersReceived`: a listener
 * Discord registers later runs first, for the URLs its filter covers, and Unbound strips CSP from its answer.
 * @param webRequest The default session's webRequest.
 */
export function installCspStripper(webRequest: WebRequest): void {
	const register = webRequest.onHeadersReceived.bind(webRequest);
	let discord:
		| { listener: HeadersReceivedListener; matches: (url: string) => boolean }
		| undefined;

	register((details, callback) => {
		const finish = (response: HeadersReceivedResponse) =>
			callback({
				...response,
				responseHeaders: withoutCsp(response.responseHeaders ?? details.responseHeaders),
			});

		if (discord?.matches(details.url)) {
			discord.listener(details, finish);
		} else {
			finish({});
		}
	});

	webRequest.onHeadersReceived = (...args) => {
		const [filter, listener] = args.length === 2 ? args : [undefined, args[0]];

		discord = listener ? { listener, matches: urlMatcher(filter?.urls) } : undefined;
	};
}
