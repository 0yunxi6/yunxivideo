import assert from 'node:assert/strict';
import test from 'node:test';
import { PasswordResetService } from './password-reset.service';

test('password reset code is one-time and revokes existing sessions', async () => {
  const user = { id: 'user-1', email: 'viewer@example.com', isActive: true };
  let resetToken: any = null;
  let sentCode = '';
  let refreshRevoked = false;
  let passwordUpdated = false;
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async () => {
        passwordUpdated = true;
        return user;
      },
    },
    passwordResetToken: {
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: any) => {
        resetToken = {
          id: 'reset-1',
          attempts: 0,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        };
        return resetToken;
      },
      findFirst: async () => resetToken,
      update: async ({ data }: any) => {
        resetToken = {
          ...resetToken,
          ...data,
          attempts:
            typeof data.attempts === 'object'
              ? resetToken.attempts + data.attempts.increment
              : data.attempts ?? resetToken.attempts,
        };
        return resetToken;
      },
    },
    refreshToken: {
      updateMany: async () => {
        refreshRevoked = true;
        return { count: 1 };
      },
    },
    $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
  };
  const config = { jwtRefreshSecret: 'test-refresh-secret-at-least-16' };
  const mail = {
    isConfigured: () => true,
    sendPasswordResetCode: async (_email: string, code: string) => {
      sentCode = code;
    },
  };
  const service = new PasswordResetService(
    prisma as never,
    config as never,
    mail as never,
  );

  await service.request(user.email);
  assert.match(sentCode, /^\d{6}$/);
  await service.confirm(user.email, sentCode, 'NewPassword8');
  assert.equal(passwordUpdated, true);
  assert.equal(refreshRevoked, true);
  assert.ok(resetToken.usedAt instanceof Date);
});
