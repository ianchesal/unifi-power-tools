import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { AiClient } from './ai/client.js';
import { createAiClient } from './ai/createAiClient.js';
import { createAiRunner } from './ai/runner.js';
import { type RunnerDeps, runHourlyChecks, runRuleTriageBackfill } from './analysis/runner.js';
import { type Ai, createAiRouter } from './api/ai.js';
import { createAnalysisRequestsRouter } from './api/analysisRequests.js';
import { createAuthRouter, requireJsonOnWrites, requireSession } from './api/auth.js';
import { createConfigRouter } from './api/config.js';
import { createEventsRouter } from './api/events.js';
import { createFindingsRouter } from './api/findings.js';
import { createPlaybookRouter } from './api/playbook.js';
import { secretEquals } from './auth/secretCompare.js';
import { getOrCreateSessionSecret, sessionKey } from './auth/session.js';
import type { Config } from './config.js';
import type { EventsDb } from './db/eventsDb.js';
import type { LensDb } from './db/lensDb.js';
import { loadHomelabServices } from './enrichment/homelabServices.js';
import { createUnifiEnricher } from './enrichment/unifiEnricher.js';
import type { SyslogListener } from './ingest/listener.js';
import type { Logger } from './logger.js';
import { createMcpServer } from './mcp/server.js';
import type { IUnifiClient } from './unifi/client.js';

export interface AppDeps {
  eventsDb: EventsDb;
  lensDb: LensDb;
  runnerDeps: RunnerDeps;
  listener: Pick<SyslogListener, 'bound' | 'droppedCount'>;
  unifiClient: IUnifiClient | null;
  // Replaces the AI client config.ai would build (tests); null is off.
  aiClient?: AiClient | null;
  logger?: Logger;
}

export function createApp(deps: AppDeps, config: Config) {
  const { eventsDb, lensDb, runnerDeps, listener, unifiClient } = deps;
  const app = express();
  // Off unless TRUST_PROXY names the proxy (never `true`: port 3002 is also
  // reachable directly, and a client could forge X-Forwarded-For). Set before
  // the rate limiters so they key on the right address.
  if (config.trustProxy !== null) {
    app.set(
      'trust proxy',
      /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy
    );
  }
  // Separate budgets: a triage run makes 100+ /mcp calls, which must not lock
  // the dashboard out (or vice versa). Static assets aren't counted at all.
  // The AI run status is polled every 2 s while a run is open, which alone
  // would use up the dashboard's budget in 10 minutes, so it has its own.
  const isAiRunStatus = (req: Request) =>
    req.method === 'GET' && req.baseUrl === '/api' && req.path === '/ai/run';
  app.use(
    ['/api', '/ready'],
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      skip: isAiRunStatus,
    })
  );
  app.get(
    '/api/ai/run',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 1200,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
  app.use(
    '/mcp',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 3000,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
  app.use(express.json());

  const enricher = createUnifiEnricher(unifiClient);
  const homelabServices = loadHomelabServices(config.homelabServicesPath);

  let ai: Ai = null;
  if (config.ai) {
    const { apiKey, model, provider } = config.ai;
    const client = deps.aiClient === undefined ? createAiClient(config.ai) : deps.aiClient;
    if (client) {
      const runner = createAiRunner({
        lensDb,
        eventsDb,
        enricher,
        homelabServices,
        client,
        trustedAdminNames: config.trustedAdminNames,
        redact: (s) => (apiKey ? s.replaceAll(apiKey, '[redacted]') : s),
        logger: deps.logger,
      });
      ai = { runner, model, provider };
    }
  }

  const mcpAuthMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!match || !secretEquals(match[1], config.mcpSecret)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };

  // Liveness: no network calls. status is ok only if syslog is bound and the
  // events DB answers.
  const coreStatus = () => {
    let eventsDbStatus: 'ok' | 'error' = 'ok';
    try {
      eventsDb.conn.prepare('SELECT 1').get();
    } catch {
      eventsDbStatus = 'error';
    }
    const bound = listener.bound();
    return {
      status: bound && eventsDbStatus === 'ok' ? ('ok' as const) : ('degraded' as const),
      syslog: { bound, droppedMessages: listener.droppedCount() },
      eventsDb: eventsDbStatus,
    };
  };

  // 503 when degraded: the Docker healthcheck only looks at the exit code, and
  // ingest stopping is the one failure that can't be recovered afterwards.
  app.get('/health', (_req, res) => {
    const core = coreStatus();
    res.status(core.status === 'ok' ? 200 : 503).json(core);
  });

  // Readiness: adds UniFi reachability. UniFi being down doesn't make the
  // service unready for ingest, so only the core status decides the code.
  app.get('/ready', async (_req, res) => {
    const core = coreStatus();
    let unifi: 'ok' | 'unavailable' | 'not_configured' = 'not_configured';
    if (unifiClient) {
      try {
        await unifiClient.get('stat/sysinfo');
        unifi = 'ok';
      } catch {
        unifi = 'unavailable';
      }
    }
    res.status(core.status === 'ok' ? 200 : 503).json({ ...core, unifi });
  });

  // Dashboard auth: /api/auth is open, everything else under /api needs a
  // session cookie, and writes must be JSON. /mcp (bearer) and /health, /ready
  // sit outside /api and are unaffected.
  const sessionSigningKey = sessionKey(getOrCreateSessionSecret(lensDb), config.dashboardPassword);
  app.use(
    '/api/auth',
    createAuthRouter({ key: sessionSigningKey, password: config.dashboardPassword })
  );
  app.use('/api', requireSession(sessionSigningKey));
  app.use('/api', requireJsonOnWrites);

  app.use('/api', createEventsRouter(eventsDb));
  app.use('/api', createFindingsRouter(lensDb, eventsDb, homelabServices));
  app.use('/api', createAnalysisRequestsRouter(lensDb, eventsDb));
  app.use('/api', createAiRouter(lensDb, ai));
  app.use('/api', createConfigRouter(config.warnings));
  app.use('/api/playbook', createPlaybookRouter(lensDb, homelabServices));

  app.post('/api/analysis/run', (_req, res) => {
    const result = runHourlyChecks(runnerDeps);
    res.json(result);
  });

  app.post('/api/admin/backfill-rule-triage', (_req, res) => {
    const result = runRuleTriageBackfill(runnerDeps);
    res.json(result);
  });

  app.post('/mcp', mcpAuthMiddleware, async (req, res, next) => {
    const mcpServer = createMcpServer(
      {
        lensDb,
        eventsDb,
        enricher,
        homelabServices,
        unifi: unifiClient
          ? { client: unifiClient, allowWrites: config.unifi?.allowWrites === true }
          : null,
      },
      { trustedAdminNames: config.trustedAdminNames }
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      mcpServer.close();
    });
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      next(err);
    }
  });

  // Production: serve web's built static output (web/dist) as a single process.
  // Resolved relative to this module's *built* location (server/dist/server.js),
  // not its source location, so it works when running the compiled dist/index.js:
  // server/dist/server.js -> ../../web/dist -> web/dist.
  // Mounted AFTER all /api, /mcp, and /health routes above so it can never shadow
  // them. If web/dist doesn't exist (e.g. server-only development), no-op rather
  // than crash the server at boot.
  const webDistDir = join(fileURLToPath(new URL('.', import.meta.url)), '../../web/dist');
  if (existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    // Express 5 (path-to-regexp v6+) no longer accepts a bare '*' route pattern,
    // so use a path-less middleware instead — it matches every method/path.
    app.use((req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api') ||
        req.path.startsWith('/mcp') ||
        req.path.startsWith('/health') ||
        req.path.startsWith('/ready')
      ) {
        next();
        return;
      }
      res.sendFile(join(webDistDir, 'index.html'));
    });
  }

  return app;
}
