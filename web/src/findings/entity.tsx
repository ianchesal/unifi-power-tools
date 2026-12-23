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

type NamedEntity = Pick<Finding, 'entity_type' | 'entity_key' | 'display_name'>;

// A signature's key is `category|signature`; the signature alone names it.
export function entityHeading(f: NamedEntity): string {
  if (f.entity_type !== 'signature') return entityName(f);
  return f.entity_key.slice(f.entity_key.indexOf('|') + 1) || f.entity_key;
}

// What a person calls this finding: a client's name when known, else its key.
export function entityName(f: NamedEntity): string {
  return f.display_name ?? f.entity_key;
}
