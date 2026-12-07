const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const providersKey = 'multifeed:provider-settings:v1';
const consumersKey = 'multifeed:consumers:v1';
const settingsKey = 'multifeed:feed-settings:v2';
const script = fs.readFileSync(path.join(__dirname, '../settings/feed_settings_storage.js'), 'utf8');

function loadSettings(entries, { rejectWrite = false } = {}) {
    const stored = new Map(entries.map(([key, value]) => [key, JSON.stringify(value)]));
    const context = {
        localStorage: {
            getItem: key => stored.get(key) ?? null,
            setItem(key, value) {
                if (rejectWrite) throw new Error('Storage is full');
                stored.set(key, value);
            }
        },
        navigator: {}
    };
    const settings = vm.runInNewContext(script + '\nFeedSettings;', context);
    return { settings, stored };
}

test('legacy consumer assignments retain the same feed ID after a rename', async () => {
    const { settings, stored } = loadSettings([
        [providersKey, { SportRadar: [{ name: 'Live' }], ExeFeed: [{ name: 'Live' }] }],
        [consumersKey, [{ id: 'consumer', name: 'Consumer', type: 'Kafka', feeds: ['SportRadar - Live'] }]]
    ]);
    const migrated = settings.read();
    const sportRadarId = migrated.providers.SportRadar[0].id;
    assert.notEqual(migrated.providers.ExeFeed[0].id, sportRadarId);
    assert.equal(migrated.consumers[0].feeds[0], sportRadarId);

    const feeds = migrated.providers.SportRadar;
    await settings.saveProviderFeeds('SportRadar', feeds, [{ ...feeds[0], name: 'Live <main>' }]);
    const saved = JSON.parse(stored.get(settingsKey));
    assert.equal(saved.consumers[0].feeds[0], sportRadarId);
    assert.equal(saved.providers.SportRadar[0].id, sportRadarId);
    assert.equal(settings.feedOptions(settings.read().providers)[0].label, 'SportRadar - Live <main>');
});

test('deleting a feed removes its ID from every consumer and preserves their other assignments', async () => {
    const { settings, stored } = loadSettings([
        [providersKey, { SportRadar: [{ name: 'Live' }], ExeFeed: [{ name: 'Live' }] }],
        [consumersKey, [
            { id: 'both', name: 'Both', feeds: ['SportRadar - Live', 'ExeFeed - Live'] },
            { id: 'one', name: 'One', feeds: ['SportRadar - Live'] },
            { id: 'other', name: 'Other', feeds: ['ExeFeed - Live'] }
        ]]
    ]);
    const { providers } = settings.read();

    await settings.saveProviderFeeds('SportRadar', providers.SportRadar, []);

    const saved = JSON.parse(stored.get(settingsKey));
    const remainingId = providers.ExeFeed[0].id;
    assert.deepEqual(saved.providers.SportRadar, []);
    assert.equal(saved.providers.ExeFeed[0].id, remainingId);
    assert.deepEqual(saved.consumers, [
        { id: 'both', name: 'Both', feeds: [remainingId] },
        { id: 'one', name: 'One', feeds: [] },
        { id: 'other', name: 'Other', feeds: [remainingId] }
    ]);
});

test('the last feed can be removed from a provider without restoring defaults', async () => {
    const { settings } = loadSettings([
        [providersKey, { SportRadar: [{ name: 'Live' }], ExeFeed: [] }],
        [consumersKey, []]
    ]);

    const { providers } = settings.read();
    await settings.saveProviderFeeds('SportRadar', providers.SportRadar, []);
    assert.equal(settings.read().providers.SportRadar.length, 0);
    assert.equal(settings.read().providers.ExeFeed.length, 0);
    assert.equal(settings.feedOptions(settings.read().providers).length, 0);
});

test('a failed write preserves both legacy feeds and their assignments', async () => {
    const { settings, stored } = loadSettings([
        [providersKey, { SportRadar: [{ name: 'Live' }], ExeFeed: [] }],
        [consumersKey, [{ id: 'consumer', name: 'Consumer', feeds: ['SportRadar - Live'] }]]
    ], { rejectWrite: true });
    const before = settings.read();

    await assert.rejects(
        settings.saveProviderFeeds('SportRadar', before.providers.SportRadar, []),
        /could not be saved/
    );
    assert.equal(stored.has(settingsKey), false);
    assert.equal(settings.read().providers.SportRadar[0].name, 'Live');
    assert.equal(settings.read().consumers[0].feeds[0], before.consumers[0].feeds[0]);
});
