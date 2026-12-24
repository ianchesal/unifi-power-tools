import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.MCP_SECRET = 'test-secret';
    process.env.DASHBOARD_PASSWORD = 'dash-password';
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('applies defaults', () => {
    delete process.env.LAN_CIDRS;
    delete process.env.PORT;
    const config = loadConfig();
    expect(config.port).toBe(3002);
    expect(config.host).toBe('127.0.0.1');
    expect(config.lanCidrs).toEqual([]);
  });

  it('parses LAN_CIDRS as a comma-separated list', () => {
    process.env.LAN_CIDRS = '10.0.0.0/8, 192.168.1.0/24';
    const config = loadConfig();
    expect(config.lanCidrs).toEqual(['10.0.0.0/8', '192.168.1.0/24']);
  });

  it('applies events DB and syslog defaults', () => {
    for (const k of ['EVENTS_DB_PATH', 'RETENTION_DAYS', 'SYSLOG_UDP_PORT', 'SYSLOG_BIND_ADDRESS', 'MAX_MESSAGE_BYTES']) {
      delete process.env[k];
    }
    const config = loadConfig();
    expect(config.eventsDbPath).toBe('./data/events.db');
    expect(config.retentionDays).toBe(90);
    expect(config.syslogUdpPort).toBe(10514);
    expect(config.syslogBindAddress).toBe('0.0.0.0');
    expect(config.maxMessageBytes).toBe(16384);
  });

  it('reads EVENTS_DB_PATH and the syslog settings', () => {
    process.env.EVENTS_DB_PATH = '/data/events.db';
    process.env.RETENTION_DAYS = '30';
    process.env.SYSLOG_UDP_PORT = '5514';
    const config = loadConfig();
    expect(config.eventsDbPath).toBe('/data/events.db');
    expect(config.retentionDays).toBe(30);
    expect(config.syslogUdpPort).toBe(5514);
  });

  it('throws when MCP_SECRET is missing', () => {
    delete process.env.MCP_SECRET;
    expect(() => loadConfig()).toThrow(/MCP_SECRET/);
  });

  it('defaults trustedAdminNames to empty and safeSignaturePrefixes to the built-in list', () => {
    delete process.env.TRUSTED_ADMIN_NAMES;
    delete process.env.SAFE_SIGNATURE_PREFIXES;
    const config = loadConfig();
    expect(config.trustedAdminNames).toEqual([]);
    expect(config.safeSignaturePrefixes).toEqual([
      'ET DROP',
      'ET CINS',
      'ET TOR',
      'ET COMPROMISED',
      'ET DSHIELD',
    ]);
  });

  it('parses TRUSTED_ADMIN_NAMES and SAFE_SIGNATURE_PREFIXES as comma-separated lists', () => {
    process.env.TRUSTED_ADMIN_NAMES = 'Ian C., Jane Doe';
    process.env.SAFE_SIGNATURE_PREFIXES = 'ET DROP, ET CUSTOM';
    const config = loadConfig();
    expect(config.trustedAdminNames).toEqual(['Ian C.', 'Jane Doe']);
    expect(config.safeSignaturePrefixes).toEqual(['ET DROP', 'ET CUSTOM']);
  });

  it('throws when DASHBOARD_PASSWORD is missing', () => {
    delete process.env.DASHBOARD_PASSWORD;
    expect(() => loadConfig()).toThrow(/DASHBOARD_PASSWORD/);
  });

  it('throws when DASHBOARD_PASSWORD equals MCP_SECRET', () => {
    process.env.DASHBOARD_PASSWORD = 'test-secret';
    expect(() => loadConfig()).toThrow(/DASHBOARD_PASSWORD must differ from MCP_SECRET/);
  });

  it('reads DASHBOARD_PASSWORD', () => {
    expect(loadConfig().dashboardPassword).toBe('dash-password');
  });

  it('defaults TRUST_PROXY to null and passes other values through', () => {
    expect(loadConfig().trustProxy).toBeNull();
    process.env.TRUST_PROXY = '172.18.0.2';
    expect(loadConfig().trustProxy).toBe('172.18.0.2');
  });

  it.each(['true', 'TRUE', 'True'])('rejects TRUST_PROXY=%s', (v) => {
    process.env.TRUST_PROXY = v;
    expect(() => loadConfig()).toThrow(/TRUST_PROXY/);
  });

  it.each([
    ['SINK_DB_PATH', 'EVENTS_DB_PATH'],
    ['DB_PATH', 'EVENTS_DB_PATH'],
    ['MCP_PORT', 'PORT'],
    ['MCP_HOST', 'HOST'],
    ['UNIFI_MCP_SERVER_URL', 'UNIFI_HOST and UNIFI_API_KEY'],
    ['UNIFI_MCP_SERVER_TOKEN', 'UNIFI_HOST and UNIFI_API_KEY'],
  ])('rejects the removed %s, naming %s', (name, replacement) => {
    process.env[name] = 'stale';
    expect(() => loadConfig()).toThrow(`${name} is no longer used`);
    expect(() => loadConfig()).toThrow(replacement);
  });

  describe('UniFi', () => {
    beforeEach(() => {
      for (const k of ['UNIFI_HOST', 'UNIFI_API_KEY', 'UNIFI_SITE', 'UNIFI_VERIFY_TLS', 'UNIFI_REQUEST_TIMEOUT_MS', 'UNIFI_ALLOW_WRITES']) {
        delete process.env[k];
      }
    });

    it('is null when neither UNIFI_HOST nor UNIFI_API_KEY is set', () => {
      expect(loadConfig().unifi).toBeNull();
    });

    it('throws when only one of UNIFI_HOST / UNIFI_API_KEY is set', () => {
      process.env.UNIFI_HOST = 'https://unifi.example';
      expect(() => loadConfig()).toThrow('UNIFI_HOST and UNIFI_API_KEY must be set together');
      delete process.env.UNIFI_HOST;
      process.env.UNIFI_API_KEY = 'key';
      expect(() => loadConfig()).toThrow('UNIFI_HOST and UNIFI_API_KEY must be set together');
    });

    it('applies defaults when both are set, writes off', () => {
      process.env.UNIFI_HOST = 'https://unifi.example';
      process.env.UNIFI_API_KEY = 'key';
      expect(loadConfig().unifi).toEqual({
        host: 'unifi.example',
        apiKey: 'key',
        site: 'default',
        verifyTls: false,
        timeoutMs: 10000,
        allowWrites: false,
      });
    });

    it.each([
      ['https://192.0.2.1', '192.0.2.1'],
      ['http://192.0.2.1/', '192.0.2.1'],
      ['HTTPS://unifi.example:8443/', 'unifi.example:8443'],
      ['192.0.2.1', '192.0.2.1'],
    ])('normalises UNIFI_HOST %s to the bare host %s', (given, host) => {
      process.env.UNIFI_HOST = given;
      process.env.UNIFI_API_KEY = 'key';
      expect(loadConfig().unifi?.host).toBe(host);
    });

    it('enables writes only for the literal "true"', () => {
      process.env.UNIFI_HOST = 'https://unifi.example';
      process.env.UNIFI_API_KEY = 'key';
      process.env.UNIFI_ALLOW_WRITES = 'TRUE';
      expect(loadConfig().unifi?.allowWrites).toBe(false);
      process.env.UNIFI_ALLOW_WRITES = '1';
      expect(loadConfig().unifi?.allowWrites).toBe(false);
      process.env.UNIFI_ALLOW_WRITES = 'true';
      expect(loadConfig().unifi?.allowWrites).toBe(true);
    });
  });

  describe('AI analysis', () => {
    beforeEach(() => {
      for (const k of Object.keys(process.env)) {
        if (k.startsWith('AI_') || k.startsWith('OPENROUTER_')) delete process.env[k];
      }
    });

    it('ai is null and nothing is warned with no AI variable set', () => {
      const config = loadConfig();
      expect(config.ai).toBeNull();
      expect(config.warnings).toEqual([]);
    });

    it.each(['anthropic', 'OpenRouter', 'LITELLM', 'litellm-proxy'])(
      'AI_PROVIDER=%s fails at startup',
      (value) => {
        process.env.AI_PROVIDER = value;
        expect(() => loadConfig()).toThrow(/AI_PROVIDER must be openrouter or litellm/);
      }
    );

    it.each([
      ['AI_API_KEY', 'sk-test'],
      ['AI_BASE_URL', 'http://litellm:4000'],
      ['AI_MODEL', 'some/model'],
      ['AI_TIMEOUT_MS', '5000'],
    ])('%s without AI_PROVIDER fails', (name, value) => {
      process.env[name] = value;
      expect(() => loadConfig()).toThrow(new RegExp(`${name} is set but AI_PROVIDER is not`));
    });

    it.each([
      ['openrouter', 'OPENROUTER_API_KEY'],
      ['openrouter', 'OPENROUTER_MODEL'],
      ['litellm', 'OPENROUTER_TIMEOUT_MS'],
      ['litellm', 'OPENROUTER_API_KEY'],
    ])('AI_PROVIDER=%s with %s fails', (provider, name) => {
      process.env.AI_PROVIDER = provider;
      process.env.AI_API_KEY = 'sk-test';
      process.env.AI_BASE_URL = 'http://localhost:4000';
      process.env.AI_MODEL = 'm';
      if (provider === 'openrouter') delete process.env.AI_BASE_URL;
      process.env[name] = 'x';
      expect(() => loadConfig()).toThrow(new RegExp(`${name} is deprecated`));
    });

    describe('AI_PROVIDER=openrouter', () => {
      beforeEach(() => {
        process.env.AI_PROVIDER = 'openrouter';
      });

      it('requires AI_API_KEY', () => {
        expect(() => loadConfig()).toThrow(/AI_PROVIDER=openrouter requires AI_API_KEY/);
        process.env.AI_API_KEY = '  ';
        expect(() => loadConfig()).toThrow(/AI_API_KEY/);
      });

      it('defaults model and timeout, with no warning', () => {
        process.env.AI_API_KEY = 'sk-or-test';
        const config = loadConfig();
        expect(config.ai).toEqual({
          provider: 'openrouter',
          apiKey: 'sk-or-test',
          model: 'anthropic/claude-haiku-5.5',
          timeoutMs: 60000,
        });
        expect(config.warnings).toEqual([]);
      });

      it('AI_MODEL and AI_TIMEOUT_MS override', () => {
        process.env.AI_API_KEY = 'sk-or-test';
        process.env.AI_MODEL = 'example/other-model';
        process.env.AI_TIMEOUT_MS = '5000';
        expect(loadConfig().ai).toMatchObject({ model: 'example/other-model', timeoutMs: 5000 });
      });

      it('AI_BASE_URL fails', () => {
        process.env.AI_API_KEY = 'sk-or-test';
        process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1';
        expect(() => loadConfig()).toThrow(/AI_BASE_URL is only used with AI_PROVIDER=litellm/);
      });

      it.each(['0', '-5', '5s', 'abc'])('AI_TIMEOUT_MS=%s fails', (value) => {
        process.env.AI_API_KEY = 'sk-or-test';
        process.env.AI_TIMEOUT_MS = value;
        expect(() => loadConfig()).toThrow(/AI_TIMEOUT_MS must be a positive integer/);
      });
    });

    describe('AI_PROVIDER=litellm', () => {
      beforeEach(() => {
        process.env.AI_PROVIDER = 'litellm';
        process.env.AI_BASE_URL = 'https://litellm.example:4000/';
        process.env.AI_MODEL = 'triage';
      });

      it('requires AI_BASE_URL', () => {
        delete process.env.AI_BASE_URL;
        expect(() => loadConfig()).toThrow(/AI_PROVIDER=litellm requires AI_BASE_URL/);
      });

      it('requires AI_MODEL', () => {
        delete process.env.AI_MODEL;
        expect(() => loadConfig()).toThrow(/AI_PROVIDER=litellm requires AI_MODEL/);
      });

      it.each(['litellm:4000', 'ftp://litellm.example', 'file:///etc/passwd', 'not a url'])(
        'AI_BASE_URL=%s fails',
        (value) => {
          process.env.AI_BASE_URL = value;
          expect(() => loadConfig()).toThrow(/AI_BASE_URL must be an http:\/\/ or https:\/\/ URL/);
        }
      );

      it('the key is optional, the timeout defaults to 120000 and a trailing slash is dropped', () => {
        const config = loadConfig();
        expect(config.ai).toEqual({
          provider: 'litellm',
          baseUrl: 'https://litellm.example:4000',
          apiKey: null,
          model: 'triage',
          timeoutMs: 120000,
        });
        expect(config.warnings).toEqual([]);
      });

      it('AI_API_KEY and AI_TIMEOUT_MS are read; a base path is kept', () => {
        process.env.AI_API_KEY = 'sk-litellm';
        process.env.AI_TIMEOUT_MS = '30000';
        process.env.AI_BASE_URL = 'https://proxy.example/v1';
        expect(loadConfig().ai).toMatchObject({
          baseUrl: 'https://proxy.example/v1',
          apiKey: 'sk-litellm',
          timeoutMs: 30000,
        });
      });

      it('warns that a key over http:// to a non-loopback host travels unencrypted', () => {
        process.env.AI_BASE_URL = 'http://litellm.lan:4000';
        process.env.AI_API_KEY = 'sk-litellm';
        const { warnings } = loadConfig();
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatch(/http:\/\/ to litellm\.lan:4000.*unencrypted/);
        expect(warnings[0]).not.toContain('sk-litellm');
      });

      it.each(['http://localhost:4000', 'http://127.0.0.1:4000', 'http://127.1.2.3', 'http://[::1]:4000'])(
        'no http:// warning for loopback %s',
        (url) => {
          process.env.AI_BASE_URL = url;
          process.env.AI_API_KEY = 'sk-litellm';
          expect(loadConfig().warnings).toEqual([]);
        }
      );

      it('no http:// warning without a key', () => {
        process.env.AI_BASE_URL = 'http://litellm.lan:4000';
        expect(loadConfig().warnings).toEqual([]);
      });
    });

    describe('deprecated OPENROUTER_* variables', () => {
      it('run OpenRouter as before, with one warning saying exactly what to change', () => {
        process.env.OPENROUTER_API_KEY = 'sk-or-test';
        const config = loadConfig();
        expect(config.ai).toEqual({
          provider: 'openrouter',
          apiKey: 'sk-or-test',
          model: 'anthropic/claude-haiku-5.5',
          timeoutMs: 60000,
        });
        expect(config.warnings).toEqual([
          'OPENROUTER_API_KEY is deprecated and will stop working in a future version. ' +
            'To switch: add AI_PROVIDER=openrouter, replace OPENROUTER_API_KEY with AI_API_KEY (same value), ' +
            'and remove every OPENROUTER_* variable: setting any of them alongside AI_PROVIDER stops startup.',
        ]);
      });

      it('the warning maps each variable that is set, and never shows a value', () => {
        process.env.OPENROUTER_API_KEY = 'sk-or-test';
        process.env.OPENROUTER_MODEL = 'example/other-model';
        process.env.OPENROUTER_TIMEOUT_MS = '5000';
        const [warning] = loadConfig().warnings;
        expect(warning).toMatch(
          /^OPENROUTER_API_KEY, OPENROUTER_MODEL and OPENROUTER_TIMEOUT_MS are deprecated/
        );
        expect(warning).toContain(
          'replace OPENROUTER_API_KEY with AI_API_KEY, OPENROUTER_MODEL with AI_MODEL and OPENROUTER_TIMEOUT_MS with AI_TIMEOUT_MS (same values)'
        );
        for (const value of ['sk-or-test', 'example/other-model', '5000']) {
          expect(warning).not.toContain(value);
        }
      });

      it('the warning leaves out variables that are not set', () => {
        process.env.OPENROUTER_API_KEY = 'sk-or-test';
        process.env.OPENROUTER_MODEL = 'example/other-model';
        const [warning] = loadConfig().warnings;
        expect(warning).toContain(
          'replace OPENROUTER_API_KEY with AI_API_KEY and OPENROUTER_MODEL with AI_MODEL (same values)'
        );
        expect(warning).not.toContain('TIMEOUT');
      });

      it('OPENROUTER_MODEL and OPENROUTER_TIMEOUT_MS override', () => {
        process.env.OPENROUTER_API_KEY = 'sk-or-test';
        process.env.OPENROUTER_MODEL = 'example/other-model';
        process.env.OPENROUTER_TIMEOUT_MS = '5000';
        expect(loadConfig().ai).toEqual({
          provider: 'openrouter',
          apiKey: 'sk-or-test',
          model: 'example/other-model',
          timeoutMs: 5000,
        });
      });

      it.each([
        ['OPENROUTER_MODEL', 'example/other-model'],
        ['OPENROUTER_TIMEOUT_MS', '5000'],
      ])('%s without the key fails', (name, value) => {
        process.env[name] = value;
        expect(() => loadConfig()).toThrow(new RegExp(`${name}.*OPENROUTER_API_KEY`));
      });

      it.each(['0', '-5', '5s', '0.5', 'abc', '1e3'])(
        'OPENROUTER_TIMEOUT_MS=%s fails at startup',
        (value) => {
          process.env.OPENROUTER_API_KEY = 'sk-or-test';
          process.env.OPENROUTER_TIMEOUT_MS = value;
          expect(() => loadConfig()).toThrow(/OPENROUTER_TIMEOUT_MS must be a positive integer/);
        }
      );

      it('blank key is treated as unset', () => {
        process.env.OPENROUTER_API_KEY = '  ';
        expect(loadConfig().ai).toBeNull();
      });
    });
  });
});
