import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDeliveryPackage, deliverToDistributor } from '../lib/distributor.ts';

const release = {
  title: 'Test Release', release_type: 'single', primary_artist: 'Artist',
  genre: 'Electronic', language: 'en', explicit: false, release_date: '2026-01-01',
  label: 'HER9AL', copyright_line: '(C) 2026', upc: null, cover_url: null,
  tracks: [{ title: 'Track', isrc: 'USAAA7700001', audio_path: 'a/b.wav' }],
  platforms: ['Spotify'],
};

test('buildDeliveryPackage is inert and maps tracks/stores', () => {
  const pkg = buildDeliveryPackage(release, { artist_name: 'Artist', country: 'US', spotify_url: null, apple_music_url: null, instagram: null });
  assert.equal(pkg.release.title, 'Test Release');
  assert.equal(pkg.tracks[0].number, 1);
  assert.equal(pkg.tracks[0].title, 'Track');
  assert.deepEqual(pkg.stores, ['Spotify']);
  assert.equal(pkg.artist?.name, 'Artist');
});

test('deliverToDistributor never contacts a provider or claims delivery', async () => {
  const pkg = buildDeliveryPackage(release, null);
  // No fetch/network: provide a tripwire global fetch that would throw if called.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error('network must not be called'); }) as any;
  try {
    const result = await deliverToDistributor(pkg);
    assert.equal(result.ok, false);
    assert.equal(result.mode, 'manual');
    assert.equal(result.providerContacted, false);
    assert.equal(result.deliveryConfirmed, false);
    assert.equal(result.package, pkg);
    assert.match(result.error, /not implemented/i);
    // No credential value is returned.
    assert.ok(!JSON.stringify(result).includes(process.env.DISTRIBUTOR_API_KEY || '\u0000'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
