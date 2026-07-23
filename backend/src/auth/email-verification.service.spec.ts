import assert from 'node:assert/strict';
import test from 'node:test';
import { EmailVerificationService } from './email-verification.service';

test('email verification marks the account verified and invalidates the code', async () => {
  const user = {
    id: 'user-1',
    email: 'viewer@example.com',
    isActive: true,
    isEmailVerified: false,
  };
  let verificationToken: any = null;
  let sentCode = '';
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async ({ data }: any) => Object.assign(user, data),
    },
    emailVerificationToken: {
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: any) => {
        verificationToken = {
          id: 'verification-1',
          attempts: 0,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        };
        return verificationToken;
      },
      findFirst: async () =>
        verificationToken?.usedAt ? null : verificationToken,
      update: async ({ data }: any) => {
        verificationToken = {
          ...verificationToken,
          ...data,
          attempts:
            typeof data.attempts === 'object'
              ? verificationToken.attempts + data.attempts.increment
              : data.attempts ?? verificationToken.attempts,
        };
        return verificationToken;
      },
    },
    $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
  };
  const config = { jwtRefreshSecret: 'test-refresh-secret-at-least-16' };
  const mail = {
    isConfigured: () => true,
    sendEmailVerificationCode: async (_email: string, code: string) => {
      sentCode = code;
    },
  };
  const service = new EmailVerificationService(
    prisma as never,
    config as never,
    mail as never,
  );

  await service.issueForUser(user);
  assert.match(sentCode, /^\d{6}$/);
  assert.deepEqual(await service.confirm(user.email, sentCode), { userId: user.id });
  assert.equal(user.isEmailVerified, true);
  assert.ok(verificationToken.usedAt instanceof Date);
  await assert.rejects(() => service.confirm(user.email, sentCode));
});
