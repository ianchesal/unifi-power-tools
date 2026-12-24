import type { AiConfig } from '../config.js';
import type { AiClient } from './client.js';
import { createLitellmClient } from './litellmClient.js';
import { createOpenRouterClient } from './openrouterClient.js';

export function createAiClient(cfg: AiConfig, fetchImpl: typeof fetch = fetch): AiClient {
  return cfg.provider === 'litellm'
    ? createLitellmClient(cfg, fetchImpl)
    : createOpenRouterClient(cfg, fetchImpl);
}
