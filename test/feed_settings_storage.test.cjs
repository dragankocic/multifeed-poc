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

    await settings.update(draft => { draft.providers.SportRadar[0].name = 'Live <main>'; });
    const saved = JSON.parse(stored.get(settingsKey));
    assert.equal(saved.consumers[0].feeds[0], sportRadarId);
    assert.equal(saved.providers.SportRadar[0].id, sportRadarId);
    assert.equal(settings.feedOptions(settings.read().providers)[0].label, 'SportRadar - Live <main>');
});

test('the last feed can be removed from a provider without restoring defaults', async () => {
    const { settings } = loadSettings([
        [providersKey, { SportRadar: [{ name: 'Live' }], ExeFeed: [] }],
        [consumersKey, []]
    ]);

    await settings.update(draft => { draft.providers.SportRadar = []; });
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
        settings.update(draft => { draft.providers.SportRadar[0].name = 'New name'; }),
        /could not be saved/
    );
    assert.equal(stored.has(settingsKey), false);
    assert.equal(settings.read().providers.SportRadar[0].name, 'Live');
    assert.equal(settings.read().consumers[0].feeds[0], before.consumers[0].feeds[0]);
});
