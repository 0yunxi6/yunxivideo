import assert from 'node:assert/strict';
import test from 'node:test';
import { HistoryService } from './history.service';

test('web history update refreshes a linked Android record', async () => {
  let mobileUpdate: Record<string, unknown> | undefined;
  const prisma = {
    playHistory: {
      upsert: async () => ({ id: 'web-history-1' }),
      count: async () => 0,
    },
    mobileHistory: {
      updateMany: async (args: Record<string, unknown>) => {
        mobileUpdate = args;
        return { count: 1 };
      },
    },
  };
  const service = new HistoryService(prisma as never);

  await service.upsert('user-1', {
    providerId: 'catalog-main',
    vodId: '181',
    title: '凡人修仙传',
    episodeName: '第181集',
    positionSec: 20,
    durationSec: 100,
  });

  assert.deepEqual((mobileUpdate?.where as Record<string, unknown>)?.catalogRef, 'catalog-main:181');
  assert.deepEqual((mobileUpdate?.data as Record<string, unknown>)?.positionSeconds, 20);
});

test('deleting web history also deletes the linked Android history', async () => {
  let mobileWhere: Record<string, unknown> | undefined;
  const prisma = {
    playHistory: {
      findFirst: async () => ({ providerId: 'catalog-main', vodId: '181' }),
      deleteMany: async () => ({ count: 1 }),
    },
    mobileHistory: {
      deleteMany: async (args: { where: Record<string, unknown> }) => {
        mobileWhere = args.where;
        return { count: 1 };
      },
    },
    $transaction: async (operations: Array<Promise<unknown>>) => Promise.all(operations),
  };
  const service = new HistoryService(prisma as never);

  await service.remove('user-1', 'web-history-1');

  assert.deepEqual(mobileWhere, {
    userId: 'user-1',
    catalogRef: 'catalog-main:181',
  });
});
