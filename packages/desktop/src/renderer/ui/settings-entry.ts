/** Marks the nodes Unbound adds to Discord's settings sidebar. */
export const ENTRY_ATTRIBUTE = 'data-unbound-settings';

export type SettingsEntryOptions = {
	document: Document;
	/** Opens Unbound's settings panel. */
	open: () => void;
	/** The label shown in the sidebar. */
	label?: string;
};

/** Stops watching Discord's settings. */
export type SettingsEntry = { dispose(): void };

// Discord names the account item in several ways across builds; the text is the last resort.
const ACCOUNT_SELECTORS = [
	'[aria-controls="my-account-tab"]',
	'#my-account-tab',
	'[data-settings-sidebar-item="my_account_panel"]',
];
const ACCOUNT_TEXT = 'My Account';
const CHECK_INTERVAL_MS = 200;
const ITEM_ROLES = new Set(['tab', 'button', 'link', 'listitem', 'option', 'menuitem', 'treeitem']);

/**
 * @description Finds the account item at the top of Discord's settings sidebar, which shows the sidebar is open.
 * @param document The document to search.
 * @returns The item, or `undefined` when settings are closed.
 */
export function findAccountItem(document: Document): HTMLElement | undefined {
	for (const selector of ACCOUNT_SELECTORS) {
		const match = document.querySelector<HTMLElement>(selector);

		if (match) {
			return match;
		}
	}

	for (const tab of document.querySelectorAll<HTMLElement>('[role="tab"]')) {
		if (tab.textContent?.trim() === ACCOUNT_TEXT) {
			return tab;
		}
	}

	const text = document.evaluate(
		`//*[normalize-space(text())="${ACCOUNT_TEXT}"]`,
		document.body,
		null,
		9, // XPathResult.FIRST_ORDERED_NODE_TYPE
		null,
	).singleNodeValue;

	return text instanceof document.defaultView!.HTMLElement ? itemOf(text) : undefined;
}

// Climbs from the label to the clickable row that holds it.
function itemOf(label: HTMLElement): HTMLElement {
	let node: HTMLElement = label;

	for (let depth = 0; depth < 6 && node.parentElement; depth++) {
		const role = node.getAttribute('role');

		if ((role && ITEM_ROLES.has(role)) || node.tagName === 'A' || node.tagName === 'BUTTON') {
			return node;
		}

		node = node.parentElement;
	}

	return label;
}

function isItem(node: Element, item: HTMLElement): boolean {
	return node.tagName === item.tagName && node.getAttribute('role') === item.getAttribute('role');
}

// Replaces the first text with the label and drops icons, avatars and selection, so the copy reads as Unbound's.
function relabel(copy: HTMLElement, label: string): void {
	const walker = copy.ownerDocument.createTreeWalker(copy, 4); // NodeFilter.SHOW_TEXT
	let first = true;

	for (let text = walker.nextNode(); text; text = walker.nextNode()) {
		if (text.textContent?.trim()) {
			text.textContent = first ? label : '';
			first = false;
		}
	}

	if (first) {
		copy.textContent = label;
	}

	for (const node of copy.querySelectorAll('svg, img, [class*="avatar"], [class*="badge"]')) {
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

		const account = findAccountItem(document);
		const list = account?.parentElement;

		if (!account || !list || list.querySelector(`[${ENTRY_ATTRIBUTE}]`)) {
			return;
		}

		// The section heading above the account item, when it sits in the same list.
		const previous = account.previousElementSibling;
		const heading = previous && !isItem(previous, account) ? previous : undefined;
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
		const first = list.firstElementChild;

		for (const node of added) {
			list.insertBefore(node, first);
		}
	}

	function schedule(): void {
		if (scheduled) return;

		// Discord changes the page constantly; looking a few times a second is enough to catch settings opening.
		scheduled = true;
		document.defaultView!.setTimeout(insert, CHECK_INTERVAL_MS);
	}

	const observer = new document.defaultView!.MutationObserver(schedule);

	observer.observe(document.body, { childList: true, subtree: true });
	schedule();

	return {
		dispose() {
			observer.disconnect();

			for (const node of document.querySelectorAll(`[${ENTRY_ATTRIBUTE}]`)) {
				node.remove();
			}
		},
	};
}
