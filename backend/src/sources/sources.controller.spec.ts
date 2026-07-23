import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request } from 'express';
import { SourcesController } from './sources.controller';

const sources = [
  { id: 'f', name: '\u9ed8\u8ba4F', enabled: true },
  { id: 'a', name: '\u9ed8\u8ba4A', enabled: true },
  { id: 'j', name: '\u9ed8\u8ba4J', enabled: true },
];

function requestWithUserAgent(userAgent: string): Request {
  return {
    get: (header: string) => (header.toLowerCase() === 'user-agent' ? userAgent : undefined),
  } as unknown as Request;
}

test('Android requests only receive the default A parser', async () => {
  const controller = new SourcesController(
    { listEnabled: async () => sources } as never,
    {} as never,
  );

  const result = await controller.list(
    requestWithUserAgent('Mozilla/5.0 (Linux; Android 14; wv)'),
  );

  assert.deepEqual(result.map((source) => source.id), ['a']);
});

test('web and desktop requests retain the enabled parser list', async () => {
  const controller = new SourcesController(
    { listEnabled: async () => sources } as never,
    {} as never,
  );

  const result = await controller.list(
    requestWithUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),
  );

  assert.deepEqual(result.map((source) => source.id), ['f', 'a', 'j']);
});
