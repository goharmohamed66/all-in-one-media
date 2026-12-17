import { describe, it, expect } from 'vitest';
import verifyUtils from './verify-utils.js';

const {
  chunk,
  isAllowedHost,
  isAllowedThumbUrl,
  normalizeVerdict,
  parseVerdictResults,
  cardToVerifyItem,
  normalizeRefImages,
  VERIFY_SCHEMA,
} = verifyUtils;

const ALLOW = ['tiktokcdn-us.com', 'tikwm.com', 'ytimg.com'];

describe('chunk', () => {
  it('splits into consecutive batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
  it('handles empty arrays and bad sizes', () => {
    expect(chunk([], 8)).toEqual([]);
    expect(chunk([1, 2], 0)).toEqual([[1], [2]]);
    expect(chunk([1, 2], -3)).toEqual([[1], [2]]);
  });
});

describe('isAllowedHost (strict suffix match)', () => {
  it('accepts the domain itself and its subdomains', () => {
    expect(isAllowedHost('tikwm.com', ALLOW)).toBe(true);
    expect(isAllowedHost('www.tikwm.com', ALLOW)).toBe(true);
    expect(isAllowedHost('p16-sign.tiktokcdn-us.com', ALLOW)).toBe(true);
  });
  it('rejects lookalike hosts that only CONTAIN the domain', () => {
    expect(isAllowedHost('tikwm.com.evil.com', ALLOW)).toBe(false);
    expect(isAllowedHost('eviltikwm.com', ALLOW)).toBe(false);
    expect(isAllowedHost('tikwm.com.co', ALLOW)).toBe(false);
  });
  it('is case-insensitive and tolerates a trailing dot', () => {
    expect(isAllowedHost('WWW.TIKWM.COM', ALLOW)).toBe(true);
    expect(isAllowedHost('www.tikwm.com.', ALLOW)).toBe(true);
  });
  it('rejects empties and IP literals not in the list', () => {
    expect(isAllowedHost('', ALLOW)).toBe(false);
    expect(isAllowedHost('127.0.0.1', ALLOW)).toBe(false);
  });
});

describe('isAllowedThumbUrl', () => {
  it('accepts allowlisted https hosts', () => {
    expect(isAllowedThumbUrl('https://p16-sign.tiktokcdn-us.com/x.jpg', ALLOW)).toBe(true);
    expect(isAllowedThumbUrl('https://www.tikwm.com/video/cover/a.webp', ALLOW)).toBe(true);
  });
  it('rejects other hosts, bad urls and non-http schemes', () => {
    expect(isAllowedThumbUrl('https://evil.example.com/x.jpg', ALLOW)).toBe(false);
    expect(isAllowedThumbUrl('https://tikwm.com.evil.com/x.jpg', ALLOW)).toBe(false);
    expect(isAllowedThumbUrl('file:///etc/passwd', ALLOW)).toBe(false);
    expect(isAllowedThumbUrl('not-a-url', ALLOW)).toBe(false);
    expect(isAllowedThumbUrl('', ALLOW)).toBe(false);
    expect(isAllowedThumbUrl(null, ALLOW)).toBe(false);
  });
  it('rejects allowlisted substring in the path only', () => {
    expect(isAllowedThumbUrl('https://evil.com/tikwm.com/x.jpg', ALLOW)).toBe(false);
  });
});

describe('normalizeVerdict', () => {
  it('maps canonical and synonym values', () => {
    expect(normalizeVerdict('match')).toBe('match');
    expect(normalizeVerdict('MATCH')).toBe('match');
    expect(normalizeVerdict('yes')).toBe('match');
    expect(normalizeVerdict('no_match')).toBe('no_match');
    expect(normalizeVerdict('different')).toBe('no_match');
  });
  it('defaults anything unknown to unsure', () => {
    expect(normalizeVerdict('maybe')).toBe('unsure');
    expect(normalizeVerdict('')).toBe('unsure');
    expect(normalizeVerdict(undefined)).toBe('unsure');
    expect(normalizeVerdict(42)).toBe('unsure');
  });
});

describe('parseVerdictResults', () => {
  it('maps model output onto expected ids', () => {
    const text = JSON.stringify({
      results: [
        { id: 'a', verdict: 'match', reason: 'نفس الزجاجة' },
        { id: 'b', verdict: 'no_match' },
      ],
    });
    const map = parseVerdictResults(text, ['a', 'b']);
    expect(map.get('a')).toEqual({ verdict: 'match', reason: 'نفس الزجاجة' });
    expect(map.get('b').verdict).toBe('no_match');
  });
  it('missing ids come back unsure', () => {
    const text = JSON.stringify({ results: [{ id: 'a', verdict: 'match' }] });
    const map = parseVerdictResults(text, ['a', 'b']);
    expect(map.get('b').verdict).toBe('unsure');
  });
  it('malformed JSON never throws — everything unsure', () => {
    const map = parseVerdictResults('{{{not json', ['x', 'y']);
    expect(map.get('x').verdict).toBe('unsure');
    expect(map.get('y').verdict).toBe('unsure');
  });
  it('ignores ids the model invented and coerces numeric ids', () => {
    const text = JSON.stringify({ results: [{ id: 123, verdict: 'match' }, { id: 'ghost', verdict: 'match' }] });
    const map = parseVerdictResults(text, ['123']);
    expect(map.size).toBe(1);
    expect(map.get('123').verdict).toBe('match');
  });
  it('truncates very long reasons', () => {
    const text = JSON.stringify({ results: [{ id: 'a', verdict: 'match', reason: 'x'.repeat(1000) }] });
    expect(parseVerdictResults(text, ['a']).get('a').reason.length).toBe(300);
  });
});

describe('cardToVerifyItem', () => {
  it('keeps only the fields verification needs, sanitized', () => {
    const item = cardToVerifyItem({
      id: 42, platform: 'tiktok', url: 'https://t.example/v/42',
      title: 'عنوان', thumbnail: 'https://cdn/x.jpg', duration: 31,
      play: 'https://direct-link', views: 999,
    });
    expect(item).toEqual({
      id: '42', rawId: '42', platform: 'tiktok', url: 'https://t.example/v/42',
      title: 'عنوان', thumbnail: 'https://cdn/x.jpg', duration: 31,
    });
  });
  it('rejects cards without an id', () => {
    expect(cardToVerifyItem({ title: 'no id' })).toBe(null);
    expect(cardToVerifyItem(null)).toBe(null);
  });
  it('caps abusive field lengths and durations', () => {
    const item = cardToVerifyItem({ id: 'a', title: 'x'.repeat(500), duration: 999999 });
    expect(item.title.length).toBe(120);
    expect(item.duration).toBe(3600);
  });
  it('strips path-traversal characters from ids (used in temp paths)', () => {
    expect(cardToVerifyItem({ id: '../../etc' }).id).toBe('etc');
    expect(cardToVerifyItem({ id: 'a/b\\c..d' }).id).toBe('abcd');
    expect(cardToVerifyItem({ id: '../..' })).toBe(null);
  });
  it('keeps the raw id for reporting even when the safe id differs', () => {
    const item = cardToVerifyItem({ id: 'weird.id/1' });
    expect(item.id).toBe('weirdid1');
    expect(item.rawId).toBe('weird.id/1');
  });
});

describe('normalizeRefImages', () => {
  it('accepts the images array shape', () => {
    const out = normalizeRefImages({ images: [{ base64: 'aaa', mediaType: 'image/png' }] });
    expect(out).toEqual([{ base64: 'aaa', mediaType: 'image/png' }]);
  });
  it('accepts the legacy single-image shape', () => {
    const out = normalizeRefImages({ imageBase64: 'bbb', mediaType: 'image/jpeg' });
    expect(out).toEqual([{ base64: 'bbb', mediaType: 'image/jpeg' }]);
  });
  it('caps to 4 images and drops empties', () => {
    const images = [1, 2, 3, 4, 5, 6].map((i) => ({ base64: 'img' + i, mediaType: 'image/jpeg' }));
    images.push({ base64: '', mediaType: 'image/jpeg' });
    expect(normalizeRefImages({ images }).length).toBe(4);
    expect(normalizeRefImages({})).toEqual([]);
    expect(normalizeRefImages(null)).toEqual([]);
  });
  it('falls back to jpeg for unknown media types', () => {
    const out = normalizeRefImages({ images: [{ base64: 'x', mediaType: 'application/evil' }] });
    expect(out[0].mediaType).toBe('image/jpeg');
  });
});

describe('VERIFY_SCHEMA', () => {
  it('constrains verdicts to the three canonical values', () => {
    expect(VERIFY_SCHEMA.properties.results.items.properties.verdict.enum)
      .toEqual(['match', 'unsure', 'no_match']);
  });
});

describe('fetchThumbBatch', () => {
  const { fetchThumbBatch } = verifyUtils;
  const allow = (u) => typeof u === 'string' && u.startsWith('https://ok/');
  const items = [
    { id: 'a', thumbnail: 'https://ok/a' },
    { id: 'b', thumbnail: 'https://evil/b' },
    { id: 'c', thumbnail: 'https://ok/c' },
    { id: 'd', thumbnail: '' },
    { id: 'e', thumbnail: 'https://ok/e' },
  ];

  it('starts every allowed download before any of them finishes', async () => {
    let started = 0;
    const seenAtStart = [];
    const fetchOne = (u) => { started++; return new Promise((r) => setTimeout(() => { seenAtStart.push(started); r({ u }); }, 10)); };
    await fetchThumbBatch(items, fetchOne, allow);
    expect(started).toBe(3);
    expect(seenAtStart).toEqual([3, 3, 3]);
  });

  it('keeps batch order and sorts each item into exactly one list', async () => {
    const fetchOne = async (u) => { if (u.endsWith('/c')) throw new Error('HTTP 403'); return { u }; };
    const r = await fetchThumbBatch(items, fetchOne, allow);
    expect(r.images.map((x) => x.item.id)).toEqual(['a', 'e']);
    expect(r.images[0].img).toEqual({ u: 'https://ok/a' });
    expect(r.skipped.map((x) => x.id)).toEqual(['b', 'd']);
    expect(r.failed.map((x) => x.id)).toEqual(['c']);
  });

  it('never calls the downloader for a URL outside the allowlist', async () => {
    const asked = [];
    await fetchThumbBatch(items, async (u) => { asked.push(u); return {}; }, allow);
    expect(asked).toEqual(['https://ok/a', 'https://ok/c', 'https://ok/e']);
  });

  it('an empty batch gives three empty lists', async () => {
    expect(await fetchThumbBatch([], async () => ({}), allow)).toEqual({ images: [], skipped: [], failed: [] });
  });
});
