import assert from 'node:assert/strict';
import test from 'node:test';
import { MobileUserService } from './mobile-user.service';

test('Android history includes web play history in a playable catalog-ref format', async () => {
  const service = new MobileUserService({
    mobileHistory: {
      findMany: async () => [
        {
          id: 'mobile-history-1',
          userId: 'user-1',
          sourceUrl: 'https://v.qq.com/x/cover/demo.html',
          catalogRef: '',
          title: 'Android only',
          seriesTitle: 'Android only',
          episode: '第1集',
          platform: 'tencent',
          platformLabel: 'tencent',
          cover: '',
          apiUrl: '',
          apiName: '',
          quality: 'auto',
          playCount: 2,
          positionSeconds: 20,
          durationSeconds: 100,
          createdAt: new Date('2026-07-13T01:00:00Z'),
          updatedAt: new Date('2026-07-13T01:00:00Z'),
        },
      ],
    },
    playHistory: {
      findMany: async () => [
        {
          id: 'web-history-1',
          userId: 'user-1',
          providerId: 'catalog-a',
          vodId: '181',
          title: '凡人修仙传',
          cover: 'https://img.example/fanren.jpg',
          episodeIndex: 180,
          episodeName: null,
          positionSec: 30,
          durationSec: 120,
          playedAt: new Date('2026-07-13T02:00:00Z'),
        },
      ],
    },
  } as never);

  const result = await service.listHistory('user-1');

  assert.equal(result.history.length, 2);
  assert.equal(result.history[0]?.id, 'web:web-history-1');
  assert.equal(result.history[0]?.sourceUrl, 'catalog-a:181');
  assert.equal(result.history[0]?.seriesTitle, '凡人修仙传');
  assert.equal(result.history[0]?.episode, '第181集');
  assert.equal(result.history[0]?.progressPercent, 25);
});

test('Android favorites includes web favorites and deduplicates by catalog identity', async () => {
  const service = new MobileUserService({
    mobileFavorite: {
      findMany: async () => [
        {
          id: 'mobile-favorite-1',
          userId: 'user-1',
          sourceUrl: 'https://v.qq.com/x/cover/qianxiang.html',
          catalogRef: 'catalog-a:27',
          title: '千香',
          seriesTitle: '千香',
          episode: '更新至27集',
          cover: '',
          platform: 'catalog-a',
          platformLabel: 'catalog-a',
          note: '',
          createdAt: new Date('2026-07-13T03:00:00Z'),
        },
      ],
    },
    favorite: {
      findMany: async () => [
        {
          id: 'web-favorite-duplicate',
          userId: 'user-1',
          providerId: 'catalog-a',
          vodId: '27',
          title: '千香',
          cover: 'https://img.example/qianxiang.jpg',
          remarks: '更新至27集',
          createdAt: new Date('2026-07-13T02:00:00Z'),
        },
        {
          id: 'web-favorite-2',
          userId: 'user-1',
          providerId: 'catalog-b',
          vodId: '181',
          title: '凡人修仙传',
          cover: '',
          remarks: null,
          createdAt: new Date('2026-07-13T01:00:00Z'),
        },
      ],
    },
  } as never);

  const result = await service.listFavorites('user-1');

  assert.equal(result.favorites.length, 2);
  assert.equal(result.favorites[0]?.id, 'mobile-favorite-1');
  assert.equal(result.favorites[0]?.sourceUrl, 'https://v.qq.com/x/cover/qianxiang.html');
  assert.equal(result.favorites[1]?.id, 'web:web-favorite-2');
  assert.equal(result.favorites[1]?.sourceUrl, 'catalog-b:181');
});

test('official Android playback resolves to a catalog item and mirrors web history', async () => {
  let mobileCreate: Record<string, unknown> | undefined;
  let webCreate: Record<string, unknown> | undefined;
  const prisma = {
    mobileHistory: {
      findUnique: async () => null,
      upsert: async (args: { create: Record<string, unknown> }) => {
        mobileCreate = args.create;
        return args.create;
      },
      count: async () => 0,
    },
    playHistory: {
      upsert: async (args: { create: Record<string, unknown> }) => {
        webCreate = args.create;
        return args.create;
      },
    },
  };
  const catalog = {
    getList: async () => ({
      providerId: 'catalog-main',
      list: [
        { vodId: '181', name: '凡人修仙传' },
        { vodId: '999', name: '凡人修仙传 解说' },
      ],
    }),
  };
  const service = new MobileUserService(prisma as never, catalog as never);

  await service.savePlayback('user-1', {
    sourceUrl: 'https://v.qq.com/x/cover/fanren/episode181.html',
    seriesTitle: '凡人修仙传',
    episode: '第181集',
    positionSeconds: 36,
    durationSeconds: 120,
  });

  assert.equal(mobileCreate?.catalogRef, 'catalog-main:181');
  assert.equal(webCreate?.providerId, 'catalog-main');
  assert.equal(webCreate?.vodId, '181');
  assert.equal(webCreate?.episodeName, '第181集');
});

test('Android progress and history deletion follow the stored catalog identity', async () => {
  let webProgressWhere: Record<string, unknown> | undefined;
  let mobileDeleteWhere: Record<string, unknown> | undefined;
  let webDeleteWhere: Record<string, unknown> | undefined;
  const prisma = {
    mobileHistory: {
      findUnique: async () => ({ catalogRef: 'catalog-main:181' }),
      updateMany: async () => ({ count: 1 }),
      deleteMany: async (args: { where: Record<string, unknown> }) => {
        mobileDeleteWhere = args.where;
        return { count: 1 };
      },
    },
    playHistory: {
      updateMany: async (args: { where: Record<string, unknown> }) => {
        webProgressWhere = args.where;
        return { count: 1 };
      },
      deleteMany: async (args: { where: Record<string, unknown> }) => {
        webDeleteWhere = args.where;
        return { count: 1 };
      },
    },
    $transaction: async (operations: Array<Promise<unknown>>) => Promise.all(operations),
  };
  const service = new MobileUserService(prisma as never);
  const officialUrl = 'https://v.qq.com/x/cover/fanren/episode181.html';

  await service.saveProgress('user-1', officialUrl, 48, 120);
  await service.removeHistory('user-1', officialUrl);

  assert.deepEqual(webProgressWhere, {
    userId: 'user-1',
    providerId: 'catalog-main',
    vodId: '181',
  });
  assert.deepEqual(mobileDeleteWhere, {
    userId: 'user-1',
    OR: [{ sourceUrl: officialUrl }, { catalogRef: 'catalog-main:181' }],
  });
  assert.deepEqual(webDeleteWhere, {
    userId: 'user-1',
    providerId: 'catalog-main',
    vodId: '181',
  });
});

test('official Android favorite resolves, mirrors, and deletes by catalog identity', async () => {
  let mobileCatalogRef = '';
  let webFavoriteVodId = '';
  let mobileDeleteWhere: Record<string, unknown> | undefined;
  const prisma = {
    mobileFavorite: {
      findUnique: async () =>
        mobileCatalogRef ? { catalogRef: mobileCatalogRef } : null,
      upsert: async (args: { create: { catalogRef: string } }) => {
        mobileCatalogRef = args.create.catalogRef;
        return args.create;
      },
      deleteMany: async (args: { where: Record<string, unknown> }) => {
        mobileDeleteWhere = args.where;
        return { count: 1 };
      },
    },
    favorite: {
      upsert: async (args: { create: { vodId: string } }) => {
        webFavoriteVodId = args.create.vodId;
        return args.create;
      },
      deleteMany: async () => ({ count: 1 }),
    },
    $transaction: async (operations: Array<Promise<unknown>>) => Promise.all(operations),
  };
  const catalog = {
    getList: async () => ({
      providerId: 'catalog-main',
      list: [{ vodId: '27', name: '千香' }],
    }),
  };
  const service = new MobileUserService(prisma as never, catalog as never);
  const officialUrl = 'https://v.youku.com/v_show/id_qianxiang.html';

  await service.addFavorite('user-1', {
    sourceUrl: officialUrl,
    seriesTitle: '千香',
  });
  await service.removeFavorite('user-1', officialUrl);

  assert.equal(mobileCatalogRef, 'catalog-main:27');
  assert.equal(webFavoriteVodId, '27');
  assert.deepEqual(mobileDeleteWhere, {
    userId: 'user-1',
    OR: [{ sourceUrl: officialUrl }, { catalogRef: 'catalog-main:27' }],
  });
});
