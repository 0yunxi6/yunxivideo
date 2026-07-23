import assert from 'node:assert/strict';
import test from 'node:test';
import { MobileContentService } from './mobile-content.service';

test('Android settings only expose the default A parser', async () => {
  const service = new MobileContentService(
    {} as never,
    {
      listEnabled: async () => [
        { id: 'parser-f', name: '\u9ED8\u8BA4F', urlPrefix: 'https://parser-f.example/?url=' },
        { id: 'parser-a', name: '\u9ED8\u8BA4A', urlPrefix: 'https://parser-a.example/?url=' },
        { id: 'parser-g', name: '\u9ED8\u8BA4G', urlPrefix: 'https://parser-g.example/?url=' },
      ],
    } as never,
    { listEnabled: async () => [] } as never,
    {} as never,
  );

  const result = await service.settings();

  assert.deepEqual(result.parserApis, [
    { id: 'parser-a', name: '\u9ED8\u8BA4A', url: 'https://parser-a.example/?url=' },
  ]);
});

test('Android episode API treats the official episode list as authoritative', async () => {
  const catalogEpisodes = [
    { index: 0, name: '第1集', url: 'https://collector.example/1.m3u8' },
    { index: 1, name: '第2集', url: 'https://collector.example/2.m3u8' },
  ];
  const service = new MobileContentService(
    {
      getList: async () => ({ list: [{ vodId: '42' }] }),
      getDetail: async () => ({
        detail: {
          name: '测试剧 第二季',
          cover: '',
          playSources: [{ from: 'collector', episodes: catalogEpisodes }],
        },
      }),
    } as never,
    {} as never,
    {} as never,
    {
      listOfficialEpisodes: async () => [
        {
          platform: 'youku',
          url: 'https://v.youku.com/v_show/id_episode1.html',
          title: '测试剧 第二季',
          episode: '第1集',
          episodeNumber: 1,
          source: 'official-test',
          score: 100,
        },
      ],
    } as never,
  );

  const result = await service.episodes('42', '测试剧 第二季');
  assert.equal(result.ok, true);
  assert.equal(result.total, 1);
  assert.equal(result.episodes[0]?.url, 'https://v.youku.com/v_show/id_episode1.html');
  assert.doesNotMatch(JSON.stringify(result), /collector\.example/);
});

test('Android search preserves an explicit platform and never invents Tencent', async () => {
  const service = new MobileContentService(
    {
      getList: async () => ({
        providerId: 'catalog',
        list: [{ vodId: '42', name: '测试剧', remarks: '更新中', cover: '' }],
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const automatic = await service.findVideo('测试剧');
  assert.equal(automatic.platform, '');
  assert.equal(automatic.candidates[0]?.platform, '');

  const bilibili = await service.findVideo('测试剧', 'bilibili');
  assert.equal(bilibili.platform, 'bilibili');
  assert.equal(bilibili.candidates[0]?.platform, 'bilibili');
});

test('Android episode API hard fails when no official page exists', async () => {
  const service = new MobileContentService(
    {
      getList: async () => ({ list: [{ vodId: '42' }] }),
      getDetail: async () => ({
        detail: {
          name: '无官方页面测试剧',
          cover: '',
          playSources: [{
            from: 'collector',
            episodes: [{ index: 0, name: '第1集', url: 'https://collector.example/1.m3u8' }],
          }],
        },
      }),
    } as never,
    {} as never,
    {} as never,
    { listOfficialEpisodes: async () => [] } as never,
  );

  const result = await service.episodes('42', '无官方页面测试剧');
  assert.equal(result.ok, false);
  assert.deepEqual(result.episodes, []);
  assert.doesNotMatch(JSON.stringify(result), /collector\.example/);
});

test('Android search prefers the complete series over stale duplicate entries', async () => {
  const service = new MobileContentService(
    {
      getList: async () => ({
        providerId: 'catalog',
        list: [
          { vodId: 'stale', name: '千香', remarks: '更新至第01集', cover: '' },
          { vodId: 'current', name: '千香', remarks: '更新至第27集', cover: '' },
          { vodId: 'commentary', name: '千香[电影解说]', remarks: '已完结', cover: '' },
        ],
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const result = await service.findVideo('千香');
  assert.equal(result.url, 'current');
  assert.equal(result.candidates[0]?.url, 'current');
  assert.equal(result.candidates.at(-1)?.url, 'commentary');
});
