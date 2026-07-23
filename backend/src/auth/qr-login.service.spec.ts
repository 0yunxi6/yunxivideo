import assert from 'node:assert/strict';
import test from 'node:test';
import { QrLoginStatus } from '@prisma/client';
import { QrLoginService } from './qr-login.service';

function createFixture() {
  let session: any = null;
  const prisma = {
    qrLoginSession: {
      create: async ({ data }: any) => {
        session = {
          id: 'qr-session-1',
          status: QrLoginStatus.PENDING,
          userId: null,
          confirmedAt: null,
          consumedAt: null,
          createdAt: new Date(),
          ...data,
        };
        return { id: session.id };
      },
      findUnique: async () => session,
      update: async ({ data }: any) => {
        session = { ...session, ...data };
        return session;
      },
      updateMany: async ({ where, data }: any) => {
        if (where.status && session.status !== where.status) return { count: 0 };
        session = { ...session, ...data };
        return { count: 1 };
      },
    },
  };
  const auth = {
    issueTokensForUser: async (userId: string) => ({
      user: { id: userId, email: 'viewer@example.com' },
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
    }),
  };
  return {
    service: new QrLoginService(prisma as never, auth as never),
    getSession: () => session,
  };
}

test('QR login can only be consumed after Android confirmation', async () => {
  const fixture = createFixture();
  const created = await fixture.service.create('browser');
  assert.match(created.qrContent, /^yunqi:\/\/login\?/);

  const pending = await fixture.service.poll(
    created.sessionId,
    created.challenge,
  );
  assert.equal(pending.status, 'pending');

  await fixture.service.confirm(
    created.sessionId,
    created.challenge,
    'user-1',
  );
  const confirmed = await fixture.service.poll(
    created.sessionId,
    created.challenge,
  );
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.accessToken, 'access-token');
  assert.equal(fixture.getSession().status, QrLoginStatus.CONSUMED);

  const consumed = await fixture.service.poll(
    created.sessionId,
    created.challenge,
  );
  assert.equal(consumed.status, 'consumed');
});

test('expired QR login never issues a browser token', async () => {
  const fixture = createFixture();
  const created = await fixture.service.create();
  fixture.getSession().expiresAt = new Date(Date.now() - 1);

  const result = await fixture.service.poll(
    created.sessionId,
    created.challenge,
  );
  assert.equal(result.status, 'expired');
  assert.equal(fixture.getSession().status, QrLoginStatus.EXPIRED);
});
