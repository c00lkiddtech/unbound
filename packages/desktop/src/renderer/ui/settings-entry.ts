/** Marks the nodes Unbound adds to Discord's settings sidebar. */
export const ENTRY_ATTRIBUTE = 'data-unbound-settings';

export type SettingsEntryOptions = {
	document: Document;
	/** Opens Unbound's settings panel. */
	open: () => void;
	/** The label shown in the sidebar. */
	label?: string;
	/** Says Unbound is already in the sidebar another way, so this entry should stay out. */
	skip?: () => boolean;
};

/** Stops watching Discord's settings. */
export type SettingsEntry = { dispose(): void };

// Discord names the account item in several ways across builds; its label is the fallback.
const ACCOUNT_SELECTORS = [
	'[aria-controls="my-account-tab"]',
	'#my-account-tab',
	'[data-settings-sidebar-item="my_account_panel"]',
];
// "My Account" in the classic sidebar, "Account" in the redesigned one.
const ACCOUNT_LABELS = new Set(['Account', 'My Account']);
// Labels further down the sidebar. The sidebar's account row sits a level or two below them, while the
// "Account" heading of the settings page itself is much further away.
const SIDEBAR_LABELS = ['Appearance', 'Voice & Video', 'Notifications', 'Data & Privacy'];
const MAX_CLIMB = 10;
const CHECK_INTERVAL_MS = 300;
const FALLBACK_INTERVAL_MS = 1000;
// A puzzle piece, drawn in the account icon's place so the entry matches the sidebar's other rows.
const ICON_PATH =
	'M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5Z';

// Climbs from the label while the ancestor holds no other text: that is the row, icon and all.
function rowOf(label: HTMLElement): HTMLElement {
	const text = label.textContent?.trim();
	const body = label.ownerDocument.body;
	let node = label;

	while (
		node.parentElement &&
		node.parentElement !== body &&
		node.parentElement.textContent?.trim() === text
	) {
		node = node.parentElement;
	}

	return node;
}

// How many levels up from the row the rest of the sidebar's labels appear.
function sidebarDistance(row: HTMLElement): number {
	let node = row.parentElement;

	for (let depth = 1; node && depth <= MAX_CLIMB; depth++) {
		const text = node.textContent ?? '';

		if (SIDEBAR_LABELS.some((label) => text.includes(label))) {
			return depth;
		}

		node = node.parentElement;
	}

	return Number.POSITIVE_INFINITY;
}

/**
 * @description Finds the account row at the top of Discord's settings sidebar, which shows settings are open.
 * @param document The document to search.
 * @returns The row, or `undefined` when settings are closed.
 */
export function findAccountItem(document: Document): HTMLElement | undefined {
	for (const selector of ACCOUNT_SELECTORS) {
		const match = document.querySelector<HTMLElement>(selector);

		if (match) {
			return match;
		}
	}

	let best: HTMLElement | undefined;
	let bestDistance = Number.POSITIVE_INFINITY;

	for (const text of textNodes(document.body)) {
		const label = text.parentElement;

		const row =
			label && ACCOUNT_LABELS.has(text.textContent?.trim() ?? '') ? rowOf(label) : undefined;
		const distance =
			row && isClickableRow(row) ? sidebarDistance(row) : Number.POSITIVE_INFINITY;

		if (row && distance < bestDistance) {
			best = row;
			bestDistance = distance;
		}
	}

	return best;
}

// The text nodes under a node. It walks every node and keeps the text ones, because some DOMs ignore a
// text-only filter.
function* textNodes(root: Node): Generator<Node> {
	const walker = root.ownerDocument!.createTreeWalker(root, 0xffffffff); // NodeFilter.SHOW_ALL

	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (node.nodeType === 3) {
			yield node;
		}
	}
}

const CLICKABLE_ROLES = new Set([
	'tab',
	'button',
	'link',
	'listitem',
	'option',
	'menuitem',
	'treeitem',
]);

// Sidebar rows have an icon or are focusable; the settings page's own "Account" heading is plain text.
function isClickableRow(row: HTMLElement): boolean {
	const role = row.getAttribute('role');

	return (
		(role !== null && CLICKABLE_ROLES.has(role)) ||
		row.hasAttribute('tabindex') ||
		row.tagName === 'A' ||
		row.tagName === 'BUTTON' ||
		row.querySelector('svg, img') !== null
	);
}

// A section heading: short text, no icon and hardly any markup.
function isHeading(node: Element): boolean {
	const text = node.textContent?.trim() ?? '';

	return (
		text.length > 0 &&
		text.length < 40 &&
		node.querySelectorAll('*').length <= 2 &&
		node.querySelector('svg, img') === null
	);
}

function isRowLike(node: Element, row: HTMLElement): boolean {
	return node.tagName === row.tagName && node.getAttribute('role') === row.getAttribute('role');
}

// Replaces the first text with the label and drops icons, avatars and selection, so the copy reads as Unbound's.
function relabel(copy: HTMLElement, label: string): void {
	let first = true;

	// Collected first, because changing text while walking can upset the walker.
	for (const text of Array.from(textNodes(copy))) {
		if (text.textContent?.trim()) {
			text.textContent = first ? label : '';
			first = false;
		}
	}

	if (first) {
		copy.textContent = label;
	}

	const [icon, ...others] = Array.from(copy.querySelectorAll('svg'));

	if (icon) {
		icon.setAttribute('viewBox', '0 0 24 24');
		icon.innerHTML = `<path fill="currentColor" d="${ICON_PATH}"/>`;
	}

	for (const node of [
		...others,
		...copy.querySelectorAll('img, [class*="avatar"], [class*="badge"]'),
	]) {
		node.remove();
	}

	for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
		node.removeAttribute('id');
		node.removeAttribute('aria-controls');
		node.removeAttribute('data-settings-sidebar-item');

		// A copy, because removing from the live list while walking it skips names.
		for (const name of Array.from(node.classList)) {
			if (/selected|active/i.test(name)) {
				node.classList.remove(name);
			}
		}
	}

	if (copy.hasAttribute('aria-selected')) {
		copy.setAttribute('aria-selected', 'false');
	}
}

/**
 * @description Adds an Unbound item, under an Unbound heading, at the top of Discord's settings sidebar. It copies
 * the account item's markup so it takes Discord's styling, and it watches the page because Discord rebuilds the
 * sidebar each time settings open.
 * @param options The document, what the item opens and its label.
 * @returns A handle that stops watching and removes the item.
 */
export function installSettingsEntry({
	document,
	open,
	label = 'Unbound',
	skip = () => false,
}: SettingsEntryOptions): SettingsEntry {
	let scheduled = false;

	function headingCopy(heading: HTMLElement): HTMLElement {
		const title = heading.cloneNode(true) as HTMLElement;

		relabel(title, label);
		title.setAttribute(ENTRY_ATTRIBUTE, 'heading');

		return title;
	}

	function insert(): void {
		scheduled = false;

		if (skip()) {
			for (const node of document.querySelectorAll(`[${ENTRY_ATTRIBUTE}]`)) node.remove();

			return;
		}

		if (document.querySelector(`[${ENTRY_ATTRIBUTE}="item"]`)) {
			return;
		}

		const account = findAccountItem(document);
		const list = account?.parentElement;

		if (!account || !list || list.querySelector(`[${ENTRY_ATTRIBUTE}]`)) {
			return;
		}

		// The section heading above the account item, when it sits in the same list.
		const previous = account.previousElementSibling;
		const heading =
			previous && isHeading(previous) && !isRowLike(previous, account) ? previous : undefined;
		const item = account.cloneNode(true) as HTMLElement;

		relabel(item, label);
		item.setAttribute(ENTRY_ATTRIBUTE, 'item');
		item.setAttribute('tabindex', '0');
		item.addEventListener('click', (event) => {
			event.preventDefault();
			event.stopPropagation();
			open();
		});
		item.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter' && event.key !== ' ') return;

			event.preventDefault();
			open();
		});

		const added =
			heading instanceof document.defaultView!.HTMLElement
				? [headingCopy(heading), item]
				: [item];
		// Above the section heading when there is one, else straight above the account row.
		const anchor = heading ?? account;

		for (const node of added) {
			list.insertBefore(node, anchor);
		}
	}

	function schedule(): void {
		if (scheduled) return;

		// Discord changes the page constantly; looking a few times a second is enough to catch settings opening.
		scheduled = true;
		document.defaultView!.setTimeout(insert, CHECK_INTERVAL_MS);
	}

	const view = document.defaultView!;
	const observer = new view.MutationObserver(schedule);
	// A slow check as well, in case a change slips past the observer.
	const interval = view.setInterval(schedule, FALLBACK_INTERVAL_MS);

	observer.observe(document.body, { childList: true, subtree: true });
	schedule();

	return {
		dispose() {
			observer.disconnect();
			view.clearInterval(interval);

			for (const node of document.querySelectorAll(`[${ENTRY_ATTRIBUTE}]`)) {
				node.remove();
			}
		},
	};
}
