import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server.js';
import { appDeps, baseConfig, loginAgent } from '../helpers.js';

describe('GET /api/config/warnings', () => {
  it('needs a session', async () => {
    const app = createApp(appDeps(), { ...baseConfig, warnings: ['deprecated'] });
    expect((await request(app).get('/api/config/warnings')).status).toBe(401);
  });

  it('lists the startup config warnings', async () => {
    const warnings = ['OPENROUTER_API_KEY ... is deprecated', 'AI_BASE_URL uses http://'];
    const agent = await loginAgent(createApp(appDeps(), { ...baseConfig, warnings }));
    const res = await agent.get('/api/config/warnings');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ warnings });
  });

  it('is an empty list with nothing to warn about', async () => {
    const agent = await loginAgent(createApp(appDeps(), baseConfig));
    expect((await agent.get('/api/config/warnings')).body).toEqual({ warnings: [] });
  });
});
