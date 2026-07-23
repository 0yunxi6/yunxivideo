import assert from 'node:assert/strict';
import test from 'node:test';
import { FavoritesService } from './favorites.service';

test('deleting a web favorite by video also deletes the linked Android favorite', async () => {
  let mobileWhere: Record<string, unknown> | undefined;
  const prisma = {
    favorite: {
      deleteMany: async () => ({ count: 1 }),
    },
    mobileFavorite: {
      deleteMany: async (args: { where: Record<string, unknown> }) => {
        mobileWhere = args.where;
        return { count: 1 };
      },
    },
    $transaction: async (operations: Array<Promise<unknown>>) => Promise.all(operations),
  };
  const service = new FavoritesService(prisma as never);

  await service.removeByVod('user-1', 'catalog-main', '27');

  assert.deepEqual(mobileWhere, {
    userId: 'user-1',
    catalogRef: 'catalog-main:27',
  });
});
