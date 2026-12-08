import type { HeadersReceivedListener, HeadersReceivedResponse, WebRequest } from 'electron';
import { describe, expect, test } from 'bun:test';

import { installCspStripper, urlMatcher, withoutCsp } from '~/main/csp';

function fakeWebRequest() {
	const state: { listener?: HeadersReceivedListener | null } = {};
	const webRequest: WebRequest = {
		onHeadersReceived(...args: unknown[]) {
			state.listener = args.at(-1) as HeadersReceivedListener | null;
		},
	};

	function respond(
		url: string,
		headers: Record<string, string[]>,
	): Promise<HeadersReceivedResponse> {
		return new Promise((resolve) =>
			state.listener!({ url, resourceType: 'mainFrame', responseHeaders: headers }, resolve),
		);
	}

	return { webRequest, respond };
}

describe('withoutCsp', () => {
	test('removes CSP headers in any case and keeps the rest', () => {
		expect(
			withoutCsp({
				'Content-Security-Policy': ["default-src 'self'"],
				'content-security-policy-report-only': ['x'],
				'X-Frame-Options': ['DENY'],
			}),
		).toEqual({ 'X-Frame-Options': ['DENY'] });
	});
});

describe('urlMatcher', () => {
	test('matches Chromium patterns', () => {
		const matches = urlMatcher(['*://*.discord.com/*']);

		expect(matches('https://canary.discord.com/app')).toBe(true);
		expect(matches('https://example.com/')).toBe(false);
		expect(urlMatcher(['<all_urls>'])('https://x.y/')).toBe(true);
		expect(urlMatcher(undefined)('https://x.y/')).toBe(true);
	});
});

describe('installCspStripper', () => {
	test('strips CSP without a Discord listener', async () => {
		const { webRequest, respond } = fakeWebRequest();

		installCspStripper(webRequest);

		const response = await respond('https://discord.com/app', {
			'content-security-policy': ['x'],
			a: ['1'],
		});

		expect(response.responseHeaders).toEqual({ a: ['1'] });
	});

	test("runs Discord's later listener for its URLs, then strips CSP from its answer", async () => {
		const { webRequest, respond } = fakeWebRequest();

		installCspStripper(webRequest);
		webRequest.onHeadersReceived({ urls: ['https://discord.com/*'] }, (details, callback) =>
			callback({ responseHeaders: { ...details.responseHeaders, added: ['yes'] } }),
		);

		const inside = await respond('https://discord.com/app', {
			'content-security-policy': ['x'],
		});
		const outside = await respond('https://cdn.example.com/a.png', { b: ['2'] });

		expect(inside.responseHeaders).toEqual({ added: ['yes'] });
		expect(outside.responseHeaders).toEqual({ b: ['2'] });
	});
});
