import dgram from 'node:dgram';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { start } from '../src/start.js';

const SYSLOG_PORT = 31614;
let dir: string;

function config(): Config {
  return {
    port: 0,
    host: '127.0.0.1',
    eventsDbPath: join(dir, 'events.db'),
    lensDbPath: join(dir, 'lens.db'),
    retentionDays: 90,
    syslogUdpPort: SYSLOG_PORT,
    syslogBindAddress: '127.0.0.1',
    maxMessageBytes: 16384,
    lanCidrs: [],
    logLevel: 'error',
    mcpSecret: 'test-secret',
    trustedAdminNames: [],
    safeSignaturePrefixes: ['ET DROP'],
    homelabServicesPath: join(dir, 'homelab-services.json'),
    dashboardPassword: 'test-password',
    trustProxy: null,
    unifi: null,
    ai: null,
    warnings: [],
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'upt-start-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('start', () => {
  it('binds the syslog listener before the boot-time analysis checks run', async () => {
    let boundAtChecks: boolean | null = null;
    const running = await start(config(), createLogger('error'), {
      beforeChecks: ({ listenerBound }) => {
        boundAtChecks = listenerBound;
      },
    });
    await running.stop();
    expect(boundAtChecks).toBe(true);
  });

  it('serves /health once started', async () => {
    const running = await start(config(), createLogger('error'));
    try {
      const address = running.httpServer.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      expect(await res.json()).toMatchObject({ status: 'ok', eventsDb: 'ok' });
    } finally {
      await running.stop();
    }
  });

  it('rejects when the syslog port is already in use', async () => {
    const squatter = dgram.createSocket('udp4');
    await new Promise<void>((resolve) => squatter.bind(SYSLOG_PORT, '127.0.0.1', resolve));
    try {
      await expect(start(config(), createLogger('error'))).rejects.toThrow();
    } finally {
      await new Promise<void>((resolve) => squatter.close(() => resolve()));
    }
  });

  it.each([
    [null, 'AI: not configured'],
    [
      {
        provider: 'openrouter' as const,
        apiKey: 'sk-or-test-0123456789',
        model: 'test/model',
        timeoutMs: 1000,
      },
      'AI: OpenRouter test/model',
    ],
    [
      {
        provider: 'litellm' as const,
        baseUrl: 'http://127.0.0.1:4000',
        apiKey: 'sk-or-test-litellm',
        model: 'triage',
        timeoutMs: 1000,
      },
      'AI: LiteLLM triage',
    ],
  ])('logs whether AI is configured, never the key (%#)', async (ai, expected) => {
    const lines: string[] = [];
    const log = (msg: string, ...args: unknown[]) => {
      lines.push([msg, ...args].map(String).join(' '));
    };
    const running = await start({ ...config(), ai }, { error: log, warn: log, info: log, debug: log });
    await running.stop();
    expect(lines).toContain(expected);
    expect(lines.join('\n')).not.toContain('sk-or-test');
  });

  it('logs each config warning at warn level', async () => {
    const warned: string[] = [];
    const quiet = () => {};
    const running = await start(
      { ...config(), warnings: ['first warning', 'second warning'] },
      { error: quiet, warn: (m: string) => warned.push(m), info: quiet, debug: quiet }
    );
    await running.stop();
    expect(warned).toEqual(['first warning', 'second warning']);
  });
});
