import { Fingerprint, Globe, type LucideIcon, Monitor } from 'lucide-react';
import type { EntityType, Finding } from '@/types';

export const ENTITY_ICON: Record<EntityType, LucideIcon> = {
  signature: Fingerprint,
  source_ip: Globe,
  client: Monitor,
};

export const ENTITY_LABEL: Record<EntityType, string> = {
  signature: 'Signature',
  source_ip: 'Source IP',
  client: 'Client',
};

// What a person calls this finding: a client's name when known, else its key.
export function entityName(f: Finding): string {
  return f.display_name ?? f.entity_key;
}
