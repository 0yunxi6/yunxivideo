import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from './catalog.service';

test('movie channel aggregates movie leaves and excludes trailers', async () => {
  const service = new CatalogService(
    {
      getDefault: async () => ({ id: 'provider', apiUrl: 'https://catalog.test/api' }),
      getEnabledById: async () => ({ id: 'provider', apiUrl: 'https://catalog.test/api' }),
    } as never,
    { resolveProxyTimeout: 1_000 } as never,
    { catalogAlias: { upsert: async () => undefined } } as never,
  );
  const fetchApi = async (_url: string, params: Record<string, string | number | undefined>) => {
    if (params.ac === 'list') {
      return {
        class: [
          { type_id: 'root-movie', type_pid: '0', type_name: '\u7535\u5f71\u7247' },
          { type_id: 'action', type_pid: 'root-movie', type_name: '\u52a8\u4f5c\u7247' },
          { type_id: 'comedy', type_pid: 'root-movie', type_name: '\u559c\u5267\u7247' },
          { type_id: 'trailer', type_pid: 'root-movie', type_name: '\u9884\u544a\u7247' },
          { type_id: 'record', type_pid: 'root-movie', type_name: '\u8bb0\u5f55\u7247' },
        ],
      };
    }
    const type = String(params.t);
    return {
      page: 1,
      pagecount: 1,
      total: 2,
      list: [1, 2].map((index) => ({
        vod_id: `${type}-${index}`,
        vod_name: ['trailer', 'record'].includes(type)
          ? '\u4e0d\u5e94\u51fa\u73b0'
          : `movie-${type}-${index}`,
        type_name: type,
      })),
    };
  };
  (service as unknown as { fetchApi: typeof fetchApi }).fetchApi = fetchApi;

  const result = await service.getChannel('movie');

  assert.equal(result.title, '\u7535\u5f71');
  assert.deepEqual(result.list.map((item) => item.vodId), [
    'action-1',
    'comedy-1',
    'action-2',
    'comedy-2',
  ]);
});
