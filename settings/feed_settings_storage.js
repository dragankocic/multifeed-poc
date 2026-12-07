const FeedSettings = (() => {
    const storageKey = 'multifeed:feed-settings:v2';
    const legacyProviderKey = 'multifeed:provider-settings:v1';
    const legacyConsumerKey = 'multifeed:consumers:v1';
    const legacyId = (provider, name) => 'feed:' + JSON.stringify([provider, name]);
    const defaultProviders = {
        SportRadar: [{ name: 'Feed 1', groups: 12, status: 'Up' }, { name: 'Feed 2', groups: 4, status: 'Error' }],
        ExeFeed: [{ name: 'Feed 1', groups: 8, status: 'Up' }]
    };
    const defaultConsumerFeedIds = [legacyId('SportRadar', 'Feed 1'), legacyId('ExeFeed', 'Feed 1')];
    const defaultConsumers = [
        { id: 'consumer-1', name: 'Consumer 1', type: 'Kafka', feeds: defaultConsumerFeedIds },
        { id: 'consumer-2', name: 'Consumer 2', type: 'Kafka', feeds: [legacyId('SportRadar', 'Feed 2')] }
    ];

    function feedOptions(providers) {
        return Object.entries(providers).flatMap(([provider, feeds]) =>
            feeds.map(feed => ({ ...feed, label: `${provider} - ${feed.name}` }))
        );
    }

    function validate({ providers, consumers }, requireIds = false) {
        if (!providers || !Object.keys(defaultProviders).every(provider => Object.hasOwn(providers, provider)) ||
            Object.values(providers).some(feeds => !Array.isArray(feeds) ||
                feeds.some(feed => typeof feed?.name !== 'string')) ||
            !Array.isArray(consumers) || consumers.some(consumer => typeof consumer?.name !== 'string' ||
                !Array.isArray(consumer.feeds) || consumer.feeds.some(feed => typeof feed !== 'string'))) {
            throw new Error();
        }
        if (requireIds) {
            const ids = Object.values(providers).flat().map(feed => feed.id);
            if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
                throw new Error();
            }
        }
    }

    function read() {
        try {
            const saved = localStorage.getItem(storageKey);
            if (saved !== null) {
                const settings = JSON.parse(saved);
                validate(settings, true);
                return settings;
            }

            const savedProviders = localStorage.getItem(legacyProviderKey);
            const savedConsumers = localStorage.getItem(legacyConsumerKey);
            const legacy = {
                providers: savedProviders === null ? defaultProviders : JSON.parse(savedProviders),
                consumers: savedConsumers === null ? defaultConsumers : JSON.parse(savedConsumers)
            };
            validate(legacy);

            const providers = Object.fromEntries(Object.entries(legacy.providers).map(([provider, feeds]) => [
                provider,
                feeds.map(feed => ({ ...feed, id: legacyId(provider, feed.name) }))
            ]));
            const idsByLabel = new Map(feedOptions(providers).map(({ id, label }) => [label, id]));
            const consumers = legacy.consumers.map(consumer => ({
                ...consumer,
                feeds: consumer.feeds.map(ref => idsByLabel.get(ref) ?? ref)
            }));
            return { providers, consumers };
        } catch {
            throw new Error('Saved feed settings could not be read. Reload and try again.');
        }
    }

    async function update(change) {
        const commit = () => {
            const settings = read();
            change(settings);
            try {
                localStorage.setItem(storageKey, JSON.stringify(settings));
            } catch {
                throw new Error('Feed settings could not be saved. Try again.');
            }
            return settings;
        };

        return navigator.locks ? navigator.locks.request(storageKey, commit) : commit();
    }

    function saveProviderFeeds(provider, previousFeeds, nextFeeds) {
        const expected = JSON.stringify(previousFeeds);
        return update(settings => {
            const currentFeeds = settings.providers[provider];
            if (JSON.stringify(currentFeeds) !== expected) {
                throw new Error('Provider settings changed. Reload and review them before saving.');
            }

            const remainingIds = new Set(nextFeeds.map(feed => feed.id));
            const deletedIds = new Set(currentFeeds.map(feed => feed.id).filter(id => !remainingIds.has(id)));
            if (deletedIds.size) {
                for (const consumer of settings.consumers) {
                    consumer.feeds = consumer.feeds.filter(id => !deletedIds.has(id));
                }
            }
            settings.providers[provider] = nextFeeds;
        });
    }

    function createFeedId() {
        return 'feed-' + (crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(16).slice(2));
    }

    return { read, update, saveProviderFeeds, feedOptions, createFeedId, defaultConsumerFeedIds };
})();
