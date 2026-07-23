import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeList, normalizeListWithAliases } from './maccms.normalizer';

test('catalog search collapses stale duplicates and keeps the current episode count', () => {
  const result = normalizeList({
    page: 1,
    pagecount: 1,
    total: 3,
    list: [
      {
        vod_id: 101,
        vod_name: '千香',
        vod_remarks: '更新至第01集',
        vod_year: '2026',
        vod_area: '中国大陆',
        type_name: '国产剧',
      },
      {
        vod_id: 102,
        vod_name: '千香',
        vod_remarks: '更新至第29集',
        vod_year: '2026',
        vod_area: '中国大陆',
        type_name: '国产剧',
      },
      {
        vod_id: 103,
        vod_name: '千香',
        vod_remarks: '全40集',
        vod_year: '2011',
        vod_area: '中国大陆',
        type_name: '国产剧',
      },
    ],
  });

  assert.equal(result.total, 3);
  assert.equal(result.list.length, 2);
  assert.equal(result.list[0]?.vodId, '102');
  assert.equal(result.list[0]?.remarks, '更新至第29集');
  assert.equal(result.list[1]?.vodId, '103');
});

test('catalog search prefers the duplicate with a real episode list and aliases the stale id', () => {
  const normalized = normalizeListWithAliases({
    page: 1,
    pagecount: 1,
    total: 2,
    list: [
      {
        vod_id: 143604,
        vod_name: '千香',
        vod_remarks: '更新至第01集',
        vod_year: '2026',
        vod_area: '中国大陆',
        type_name: '国产剧',
        vod_play_url: '',
      },
      {
        vod_id: 143603,
        vod_name: '千香',
        vod_remarks: '已完结',
        vod_year: '2026',
        vod_area: '中国大陆',
        type_name: '国产剧',
        vod_play_from: 'lzm3u8',
        vod_play_url: '第01集$https://example.test/episode-01.m3u8',
      },
    ],
  });

  assert.equal(normalized.result.list.length, 1);
  assert.equal(normalized.result.list[0]?.vodId, '143603');
  assert.deepEqual(normalized.aliases, [
    { fromVodId: '143604', toVodId: '143603' },
  ]);
});
