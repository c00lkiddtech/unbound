import type { ThemeManager } from '~/renderer/themes/manager';
import type { PluginManager } from '~/renderer/plugins';
import type { DesktopBridge } from '~/shared/bridge';
import { supportsDesktop } from '~/shared/manifest';

export type PanelOptions = {
	document: Document;
	plugins: PluginManager;
	themes: ThemeManager;
	bridge: DesktopBridge;
	version: string;
};

/**
 * The settings panel: opened with Cmd+Shift+U, or `unbound.panel.open()` from DevTools, and shown inside Discord's
 * settings by `mount`.
 */
export type Panel = {
	open(): void;
	close(): void;
	toggle(): void;
	isOpen(): boolean;
	/** Draws the panel inside a page, without the overlay, until the returned function is called. */
	mount(container: HTMLElement): () => void;
};

const ROOT_ID = 'unbound-panel';

// Built from Discord's own variables with fallbacks, so the panel follows the applied theme.
const OVERLAY_STYLES = `
#${ROOT_ID} { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center;
	background: rgb(0 0 0 / 0.6); font-family: var(--font-primary, system-ui, sans-serif); }
`;

// The card's rules, written for the overlay and rescoped for a copy inside Discord's settings.
const CARD_STYLES = `
#${ROOT_ID} .ubd-card { width: min(560px, 92vw); max-height: 78vh; display: flex; flex-direction: column; border-radius: 12px;
	background: var(--background-base-lower, #1e1f22); color: var(--text-default, #dbdee1); box-shadow: 0 12px 40px rgb(0 0 0 / 0.5); }
#${ROOT_ID} header, #${ROOT_ID} footer { display: flex; align-items: center; gap: 8px; padding: 16px 20px; }
#${ROOT_ID} header h1 { flex: 1; margin: 0; font-size: 18px; font-weight: 700; }
#${ROOT_ID} header span { font-size: 12px; opacity: 0.6; }
#${ROOT_ID} main { overflow: auto; padding: 0 20px; }
#${ROOT_ID} h2 { margin: 16px 0 8px; font-size: 12px; font-weight: 700; text-transform: uppercase; opacity: 0.7; }
#${ROOT_ID} label { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; margin-bottom: 6px; border-radius: 8px;
	background: var(--background-base-low, #2b2d31); cursor: pointer; }
#${ROOT_ID} label.ubd-disabled { cursor: default; opacity: 0.6; }
#${ROOT_ID} label input { margin-top: 3px; }
#${ROOT_ID} .ubd-name { font-weight: 600; }
#${ROOT_ID} .ubd-description { font-size: 13px; opacity: 0.75; }
#${ROOT_ID} .ubd-failure { font-size: 12px; color: var(--text-feedback-critical, #f23f43); }
#${ROOT_ID} .ubd-empty { font-size: 13px; opacity: 0.6; padding: 4px 0 8px; }
#${ROOT_ID} footer { justify-content: flex-end; }
#${ROOT_ID} button { border: 0; border-radius: 6px; padding: 8px 14px; font: inherit; font-size: 14px; cursor: pointer;
	background: var(--background-base-low, #2b2d31); color: inherit; }
#${ROOT_ID} button.ubd-primary { background: var(--background-brand, #5865f2); color: #fff; }
`;

const EMBED_CLASS = 'ubd-embed';
const EMBED_STYLES = `${CARD_STYLES.replaceAll(`#${ROOT_ID}`, `.${EMBED_CLASS}`)}
.${EMBED_CLASS} { font-family: var(--font-primary, system-ui, sans-serif); }
.${EMBED_CLASS} .ubd-card { width: 100%; max-height: none; background: transparent; box-shadow: none; }
.${EMBED_CLASS} header, .${EMBED_CLASS} footer, .${EMBED_CLASS} main { padding-left: 0; padding-right: 0; }
`;

type ElementProps = { className?: string; text?: string };

type Row = {
	name: string;
	description: string;
	failure?: string;
	input: HTMLInputElement;
	disabled?: boolean;
};

/**
 * @description Installs the settings panel. It is plain DOM rather than Discord's components, so it keeps
 * working when a Discord update moves the modules plugins patch.
 * @param options The managers it controls, the bridge and the document to draw in.
 * @returns Controls for opening and closing it.
 */
export function installPanel({ document, plugins, themes, bridge, version }: PanelOptions): Panel {
	let root: HTMLElement | undefined;
	const embeds = new Set<HTMLElement>();
	const unsubscribes: (() => void)[] = [];

	function element<K extends keyof HTMLElementTagNameMap>(
		tag: K,
		props: ElementProps = {},
	): HTMLElementTagNameMap[K] {
		const node = document.createElement(tag);

		if (props.className) {
			node.className = props.className;
		}

		if (props.text !== undefined) {
			node.textContent = props.text;
		}

		return node;
	}

	function row({ name, description, failure, input, disabled }: Row): HTMLLabelElement {
		const label = element('label', { className: disabled ? 'ubd-disabled' : undefined });
		const text = element('div');

		input.disabled = Boolean(disabled);
		text.append(element('div', { className: 'ubd-name', text: name }));
		text.append(element('div', { className: 'ubd-description', text: description }));

		if (failure) {
			text.append(element('div', { className: 'ubd-failure', text: failure }));
		}

		label.append(input, text);

		return label;
	}

	function pluginRows(): HTMLElement[] {
		const list = plugins.list();

		if (!list.length) {
			return [
				element('div', {
					className: 'ubd-empty',
					text: `No plugins yet. Add folders to ${bridge.paths.plugins}.`,
				}),
			];
		}

		return list.map((plugin) => {
			const input = element('input');

			input.type = 'checkbox';
			input.checked = plugins.isEnabled(plugin.manifest.id);
			input.addEventListener('change', () => void plugins.toggle(plugin.manifest.id));

			return row({
				name: plugin.manifest.name,
				description: plugin.manifest.description,
				failure: plugin.failure,
				input,
				disabled: !supportsDesktop(plugin.manifest),
			});
		});
	}

	function themeRows(): HTMLElement[] {
		const applied = themes.applied();

		function radio(id: string | null): HTMLInputElement {
			const input = element('input');

			input.type = 'radio';
			input.name = 'unbound-theme';
			input.checked = applied === id;
			input.addEventListener('change', () => themes.apply(id));

			return input;
		}

		return [
			row({ name: "Discord's colours", description: 'No theme.', input: radio(null) }),
			...themes.list().map((theme) =>
				row({
					name: theme.manifest.name,
					description: theme.manifest.description,
					failure: theme.failure,
					input: radio(theme.manifest.id),
				}),
			),
		];
	}

	function button(text: string, onClick: () => void, primary = false): HTMLButtonElement {
		const node = element('button', { text, className: primary ? 'ubd-primary' : undefined });

		node.type = 'button';
		node.addEventListener('click', onClick);

		return node;
	}

	function card(embedded: boolean): HTMLElement {
		const node = element('div', { className: 'ubd-card' });
		const header = element('header');
		const main = element('main');
		const footer = element('footer');

		header.append(
			element('h1', { text: 'Unbound' }),
			element('span', { text: `desktop ${version}` }),
		);
		main.append(element('h2', { text: 'Plugins' }), ...pluginRows());
		main.append(element('h2', { text: 'Themes' }), ...themeRows());
		footer.append(
			button('Open folder', () => void bridge.openDataFolder()),
			button('Reload Discord', () => document.defaultView?.location.reload()),
		);

		if (!embedded) {
			footer.append(button('Done', close, true));
		}

		node.append(header, main, footer);

		return node;
	}

	function render(): void {
		root?.replaceChildren(
			element('style', { text: OVERLAY_STYLES + CARD_STYLES }),
			card(false),
		);

		for (const host of embeds) {
			host.replaceChildren(element('style', { text: EMBED_STYLES }), card(true));
		}
	}

	// Follows the managers while the panel is shown anywhere.
	function syncSubscriptions(): void {
		const shown = root !== undefined || embeds.size > 0;

		if (shown && !unsubscribes.length) {
			unsubscribes.push(plugins.subscribe(render), themes.subscribe(render));
		} else if (!shown) {
			for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
		}
	}

	function mount(container: HTMLElement): () => void {
		const host = element('div', { className: EMBED_CLASS });

		embeds.add(host);
		container.append(host);
		syncSubscriptions();
		render();

		return () => {
			host.remove();
			embeds.delete(host);
			syncSubscriptions();
		};
	}

	function open(): void {
		if (root) return;

		root = element('div');
		root.id = ROOT_ID;
		root.addEventListener('click', (event) => {
			if (event.target === root) {
				close();
			}
		});

		document.body.append(root);
		syncSubscriptions();
		render();
	}

	function close(): void {
		root?.remove();
		root = undefined;
		syncSubscriptions();
	}

	function toggle(): void {
		if (root) {
			close();
		} else {
			open();
		}
	}

	document.addEventListener(
		'keydown',
		(event) => {
			if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyU') {
				event.preventDefault();
				toggle();
			} else if (event.key === 'Escape' && root) {
				event.stopPropagation();
				close();
			}
		},
		true,
	);

	return { open, close, toggle, isOpen: () => root !== undefined, mount };
}
