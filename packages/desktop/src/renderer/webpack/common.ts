import { findByProps, findStore } from '~/renderer/webpack/search';

const FINDERS = {
	React: () => findByProps('useState', 'createElement', 'Fragment'),
	ReactDOM: () => findByProps('createPortal', 'flushSync'),
	FluxDispatcher: () => findByProps('dispatch', 'subscribe', 'unsubscribe', 'register'),
	UserStore: () => findStore('UserStore'),
	GuildStore: () => findStore('GuildStore'),
	ChannelStore: () => findStore('ChannelStore'),
	MessageStore: () => findStore('MessageStore'),
	SelectedChannelStore: () => findStore('SelectedChannelStore'),
	SelectedGuildStore: () => findStore('SelectedGuildStore'),
	RelationshipStore: () => findStore('RelationshipStore'),
	PresenceStore: () => findStore('PresenceStore'),
};

/** The Discord modules plugins reach for most, keyed by name. */
export type CommonModules = { [Name in keyof typeof FINDERS]: ReturnType<(typeof FINDERS)[Name]> };

/**
 * @description Builds the common modules as lazy getters: each is looked up on first read and kept once found,
 * so reading one before Discord loads it returns `undefined` and a later read retries.
 * @returns The common modules.
 */
export function createCommonModules(): CommonModules {
	const found = new Map<string, unknown>();
	const descriptors: PropertyDescriptorMap = {};

	for (const [name, finder] of Object.entries(FINDERS)) {
		descriptors[name] = {
			enumerable: true,
			get() {
				if (!found.has(name)) {
					const value = finder();

					if (value !== undefined) {
						found.set(name, value);
					}

					return value;
				}

				return found.get(name);
			},
		};
	}

	return Object.defineProperties({}, descriptors) as CommonModules;
}
