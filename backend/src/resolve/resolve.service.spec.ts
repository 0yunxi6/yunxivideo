import assert from 'node:assert/strict';
import test from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { ResolveService, type OfficialEpisodeResolveResult } from './resolve.service';

const source = {
  id: 'source-1',
  name: 'test',
  urlPrefix: 'https://parser.example/?url=',
  enabled: true,
};

function createService(): ResolveService {
  return new ResolveService(
    {
      findOne: async () => source,
      listEnabled: async () => [source],
    } as never,
    {
      getEnabledDomains: async () => [],
      listEnabled: async () => [],
    } as never,
    { resolveProxyTimeout: 15_000 } as never,
  );
}

const officialPages = {
  tencent: 'https://v.qq.com/x/cover/abc/ep1.html',
  bilibili: 'https://www.bilibili.com/bangumi/play/ep123',
  youku: 'https://v.youku.com/v_show/id_XNj.html',
  mgtv: 'https://www.mgtv.com/b/123/456.html',
  iqiyi: 'https://www.iqiyi.com/v_test.html',
} as const;

test('all supported official platforms always go through a parser', async () => {
  for (const [platform, url] of Object.entries(officialPages)) {
    const result = await createService().resolveEpisode(url, undefined, {
      title: '测试影片',
      episodeName: '第1集',
      episodeIndex: 0,
    });
    assert.equal(result.type, 'parse');
    assert.equal(result.format, 'other');
    assert.equal(result.parseTargetPlatform, platform);
    assert.equal(result.parseTargetUrl, url);
    assert.equal(result.playUrl, source.urlPrefix + encodeURIComponent(url));
  }
});

test('Android default A overrides a submitted source while web keeps its selection', async () => {
  const defaultA = {
    id: 'source-a',
    name: '\u9ed8\u8ba4A',
    urlPrefix: 'https://a.parser.example/?url=',
    enabled: true,
  };
  const submitted = {
    id: 'source-f',
    name: '\u9ed8\u8ba4F',
    urlPrefix: 'https://f.parser.example/?url=',
    enabled: true,
  };
  const sources = [submitted, defaultA];
  const service = new ResolveService(
    {
      findOne: async (id: string) => sources.find((item) => item.id === id),
      listEnabled: async () => sources,
    } as never,
    {
      getEnabledDomains: async () => [],
      listEnabled: async () => [],
    } as never,
    { resolveProxyTimeout: 15_000 } as never,
  );

  const android = await service.resolveEpisode(
    officialPages.tencent,
    submitted.id,
    { preferDefaultA: true },
  );
  const web = await service.resolveEpisode(
    officialPages.tencent,
    submitted.id,
  );

  assert.equal(android.sourceId, defaultA.id);
  assert.equal(
    android.playUrl,
    defaultA.urlPrefix + encodeURIComponent(officialPages.tencent),
  );
  assert.equal(web.sourceId, submitted.id);
  assert.equal(
    web.playUrl,
    submitted.urlPrefix + encodeURIComponent(officialPages.tencent),
  );
});

test('a media direct URL is replaced by an official page and never played directly', async () => {
  const service = createService();
  const match: OfficialEpisodeResolveResult = {
    platform: 'iqiyi',
    url: officialPages.iqiyi,
    title: '测试影片',
    episode: '第2集',
    source: 'test-search',
    score: 100,
    episodeNumber: 2,
  };
  (service as any).resolveOfficialEpisode = async () => match;

  const result = await service.resolveEpisode(
    'https://cdn.example/video/episode-2.m3u8',
    undefined,
    { title: '测试影片', episodeName: '第2集', episodeIndex: 1 },
  );

  assert.equal(result.type, 'parse');
  assert.equal(result.parseTargetUrl, officialPages.iqiyi);
  assert.doesNotMatch(result.playUrl, /cdn\.example/);
});

test('missing official match is a hard failure with no source fallback', async () => {
  const service = createService();
  (service as any).resolveOfficialEpisode = async () => null;
  (service as any).resolveTencentEpisodeUrl = async () => null;

  await assert.rejects(
    service.resolveEpisode('https://source.example/share/42', undefined, {
      title: '不存在回退的影片',
      episodeName: '第3集',
      episodeIndex: 2,
    }),
    NotFoundException,
  );
});

test('season title and episode number select the exact official episode', async () => {
  const service = createService();
  const candidates: OfficialEpisodeResolveResult[] = [1, 2].map((episode) => ({
    platform: 'tencent',
    url: `https://v.qq.com/x/cover/season2/ep${episode}.html`,
    title: '庆余年 第二季',
    episode: `第${episode}集`,
    episodeNumber: episode,
    source: 'test-search',
    score: 0,
  }));
  (service as any).findTencentOfficialEpisodes = async () => candidates;
  (service as any).findBilibiliOfficialEpisodes = async () => [];
  (service as any).findYoukuOfficialEpisodes = async () => [];
  (service as any).findIqiyiOfficialEpisodes = async () => [];
  (service as any).findOfficialEpisodesVia360 = async () => [];

  const result = await service.resolveOfficialEpisode(
    { title: '庆余年 第二季', episodeName: '第2集', episodeIndex: 1 },
    'https://source.example/2.m3u8',
  );

  assert.equal(result?.episodeNumber, 2);
  assert.match(result?.url ?? '', /ep2\.html$/);
});

test('an explicit platform wins when that platform has official candidates', async () => {
  const service = createService();
  const candidate = (
    platform: OfficialEpisodeResolveResult['platform'],
    url: string,
  ): OfficialEpisodeResolveResult => ({
    platform,
    url,
    title: '同名影片',
    episode: '第1集',
    episodeNumber: 1,
    source: 'test-search',
    score: 0,
  });
  (service as any).findTencentOfficialEpisodes = async () => [
    candidate('tencent', officialPages.tencent),
  ];
  (service as any).findBilibiliOfficialEpisodes = async () => [];
  (service as any).findYoukuOfficialEpisodes = async () => [];
  (service as any).findIqiyiOfficialEpisodes = async () => [];
  (service as any).findOfficialEpisodesVia360 = async (
    _title: string,
    platform: string,
  ) =>
    platform === 'iqiyi'
      ? [candidate('iqiyi', officialPages.iqiyi)]
      : [];

  const result = await service.listOfficialEpisodes('同名影片', {
    sourceFrom: 'iqiyi',
  });
  assert.equal(result[0]?.platform, 'iqiyi');
});

test('official episode lists from the same platform are merged by episode number', async () => {
  const service = createService();
  const youkuEpisode = (episodeNumber: number, source: string) => ({
    platform: 'youku' as const,
    url: `https://v.youku.com/v_show/id_episode${episodeNumber}.html`,
    title: '千香',
    episode: `第${episodeNumber}集`,
    episodeNumber,
    source,
    score: 100,
  });
  (service as any).findTencentOfficialEpisodes = async () => [];
  (service as any).findBilibiliOfficialEpisodes = async () => [];
  (service as any).findIqiyiOfficialEpisodes = async () => [];
  (service as any).findYoukuOfficialEpisodes = async () =>
    [25, 26, 27].map((episode) => youkuEpisode(episode, 'youku-search'));
  (service as any).findOfficialEpisodesVia360 = async (
    _title: string,
    platform: string,
  ) => platform === 'youku'
    ? Array.from({ length: 24 }, (_, index) =>
        youkuEpisode(index + 1, '360-youku'))
    : [];

  const result = await service.listOfficialEpisodes('千香', {
    sourceFrom: 'youku',
  });
  assert.equal(result.length, 27);
  assert.equal(result[0]?.episodeNumber, 1);
  assert.equal(result.at(-1)?.episodeNumber, 27);
  assert.equal(result.at(-1)?.source, 'youku-search');
});

test('official searches also try a catalog title without its trailing year', () => {
  const variants = (createService() as unknown as {
    titleSearchVariants(title: string): string[];
  }).titleSearchVariants('凡人修仙传2020');

  assert.ok(variants.includes('凡人修仙传'));
});

function createHlsBody(content: string, onConsumed?: () => void) {
  return {
    async text() {
      onConsumed?.();
      return content;
    },
    async *[Symbol.asyncIterator]() {
      if (content) yield Buffer.from(content);
      onConsumed?.();
    },
  };
}

function createHlsResponse(range?: string) {
  const headers: Record<string, string | string[]> = {};
  const chunks: Buffer[] = [];
  const state: { statusCode?: number; sent?: string } = {};
  const res = {
    req: { headers: range ? { range } : {} },
    headersSent: false,
    writableEnded: false,
    removeHeader() {
      return this;
    },
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    status(statusCode: number) {
      state.statusCode = statusCode;
      return this;
    },
    send(body: unknown) {
      state.sent = String(body);
      this.headersSent = true;
      this.writableEnded = true;
      return this;
    },
    write(chunk: Uint8Array) {
      chunks.push(Buffer.from(chunk));
      this.headersSent = true;
      return true;
    },
    end() {
      this.writableEnded = true;
      return this;
    },
  };
  return { res, headers, chunks, state };
}

function stubHlsValidation(service: ResolveService, calls: string[]) {
  (service as any).validateHlsTarget = async (rawUrl: string) => {
    calls.push(rawUrl);
    const url = new URL(rawUrl);
    return { url, host: url.hostname.toLowerCase() };
  };
}

test('HLS redirects are drained, revalidated, and rewritten from the final URL', async () => {
  const service = createService();
  const validationCalls: string[] = [];
  const requestCalls: Array<{ url: string; headers: Record<string, string> }> = [];
  let redirectBodyDrained = false;
  stubHlsValidation(service, validationCalls);

  const manifest = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    'low/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080',
    'high/index.m3u8',
  ].join('\n');
  const responses = [
    {
      statusCode: 302,
      headers: { location: '../play/master.m3u8' },
      body: createHlsBody('redirect', () => {
        redirectBodyDrained = true;
      }),
    },
    {
      statusCode: 200,
      headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      body: createHlsBody(manifest),
    },
  ];
  (service as any).requestHlsUpstream = async (
    url: string,
    headers: Record<string, string>,
  ) => {
    requestCalls.push({ url, headers });
    return responses.shift();
  };

  const output = createHlsResponse();
  await service.proxyHls('https://edge.example/start/list.m3u8', output.res as never);

  assert.equal(redirectBodyDrained, true);
  assert.deepEqual(validationCalls, [
    'https://edge.example/start/list.m3u8',
    'https://edge.example/play/master.m3u8',
  ]);
  assert.deepEqual(
    requestCalls.map((call) => call.url),
    validationCalls,
  );
  const high = `/api/resolve/hls?url=${encodeURIComponent(
    'https://edge.example/play/high/index.m3u8',
  )}&v=20260715r2`;
  const low = `/api/resolve/hls?url=${encodeURIComponent(
    'https://edge.example/play/low/index.m3u8',
  )}&v=20260715r2`;
  assert.ok((output.state.sent ?? '').indexOf(high) < (output.state.sent ?? '').indexOf(low));
});

test('Fongmi playback starts HLS and bypasses stale redirect cache entries', () => {
  const html = (createService() as any).injectFongmiParsedPlaybackProxy(
    '<html><head></head><body></body></html>',
    'json.fongmi.cc',
    officialPages.tencent,
  );

  assert.match(html, /autoStartLoad: true/);
  assert.match(html, /hls\.startLoad\(-1\)/);
  assert.match(html, /&v=20260715r2/);
});

test('HLS segments forward Range and preserve partial response headers', async () => {
  const service = createService();
  const validationCalls: string[] = [];
  let upstreamHeaders: Record<string, string> | undefined;
  stubHlsValidation(service, validationCalls);
  (service as any).requestHlsUpstream = async (
    _url: string,
    headers: Record<string, string>,
  ) => {
    upstreamHeaders = headers;
    return {
      statusCode: 206,
      headers: {
        'content-type': 'video/mp2t',
        'content-length': '4',
        'content-range': 'bytes 100-103/1000',
        'accept-ranges': 'bytes',
        etag: 'segment-v1',
      },
      body: createHlsBody('DATA'),
    };
  };

  const output = createHlsResponse('bytes=100-103');
  await service.proxyHls('https://cdn.example/segment.ts', output.res as never);

  assert.equal(upstreamHeaders?.range, 'bytes=100-103');
  assert.equal(output.state.statusCode, 206);
  assert.equal(output.headers['content-range'], 'bytes 100-103/1000');
  assert.equal(output.headers['accept-ranges'], 'bytes');
  assert.equal(output.headers['content-length'], '4');
  assert.equal(Buffer.concat(output.chunks).toString(), 'DATA');
});

test('HLS redirect chains stop after three hops without destroying bodies', async () => {
  const service = createService();
  const validationCalls: string[] = [];
  let requestCount = 0;
  let drainedBodies = 0;
  stubHlsValidation(service, validationCalls);
  (service as any).requestHlsUpstream = async () => {
    requestCount += 1;
    return {
      statusCode: 302,
      headers: { location: `/hop-${requestCount}.ts` },
      body: createHlsBody('', () => {
        drainedBodies += 1;
      }),
    };
  };

  const output = createHlsResponse();
  await assert.rejects(
    service.proxyHls('https://cdn.example/hop-0.ts', output.res as never),
    /HLS redirect limit exceeded/,
  );
  assert.equal(requestCount, 4);
  assert.equal(drainedBodies, 4);
  assert.equal(validationCalls.length, 4);
});

test('an unsafe HLS redirect is drained and blocked before the next request', async () => {
  const service = createService();
  const validationCalls: string[] = [];
  let requestCount = 0;
  let redirectBodyDrained = false;
  (service as any).validateHlsTarget = async (rawUrl: string) => {
    validationCalls.push(rawUrl);
    if (rawUrl.includes('127.0.0.1')) throw new Error('blocked redirect');
    const url = new URL(rawUrl);
    return { url, host: url.hostname.toLowerCase() };
  };
  (service as any).requestHlsUpstream = async () => {
    requestCount += 1;
    return {
      statusCode: 302,
      headers: { location: 'http://127.0.0.1/private.ts' },
      body: createHlsBody('redirect', () => {
        redirectBodyDrained = true;
      }),
    };
  };

  const output = createHlsResponse();
  await assert.rejects(
    service.proxyHls('https://cdn.example/start.ts', output.res as never),
    /blocked redirect/,
  );
  assert.equal(redirectBodyDrained, true);
  assert.equal(requestCount, 1);
  assert.deepEqual(validationCalls, [
    'https://cdn.example/start.ts',
    'http://127.0.0.1/private.ts',
  ]);
});
