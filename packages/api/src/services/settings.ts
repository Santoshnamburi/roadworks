import type { Knex } from 'knex';
import { config } from '../config.js';

/**
 * Application settings stored in `app_settings` (admin-toggleable at runtime),
 * with environment-variable defaults. This is where the four Variants live.
 */
export type VariantKey = 'variantA_highValueSkip' | 'variantB_workingHours' | 'variantC_singleReopen' | 'variantD_officerLeave';

export const VARIANTS: { key: VariantKey; label: string; default: boolean; description: string }[] = [
  {
    key: 'variantA_highValueSkip',
    label: 'Variant A — High-value skip',
    default: false,
    description: 'Grievances with an amount over ₹25,00,000 skip Level 1 and start at Level 2.',
  },
  {
    key: 'variantB_workingHours',
    label: 'Variant B — Working hours',
    default: false,
    description: 'SLA counted in working hours (09:30–18:00 IST) instead of working days.',
  },
  {
    key: 'variantC_singleReopen',
    label: 'Variant C — Single reopen',
    default: false,
    description: 'A contractor may reopen once; a second dispute goes straight to Level 3 with a 3-working-day deadline.',
  },
  {
    key: 'variantD_officerLeave',
    label: 'Variant D — Officer leave',
    default: false,
    description: 'Grievances routed to an officer on leave go to their named alternate; both names are recorded.',
  },
];

const envDefaults: Record<VariantKey, boolean> = {
  variantA_highValueSkip: false,
  variantB_workingHours: false,
  variantC_singleReopen: false,
  variantD_officerLeave: false,
};

export async function getSettings(db: Knex): Promise<Record<string, string>> {
  const rows = await db('app_settings').select('key', 'value');
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

export async function getVariant(db: Knex, key: VariantKey): Promise<boolean> {
  const map = await getSettings(db);
  const raw = map[key];
  if (raw === undefined || raw === '') return envDefaults[key];
  return raw === 'true' || raw === '1';
}

export async function setVariant(db: Knex, key: VariantKey, value: boolean): Promise<void> {
  await db('app_settings')
    .insert({ key, value: String(value), updated_at: new Date().toISOString() })
    .onConflict('key')
    .merge({ value: String(value), updated_at: new Date().toISOString() });
}

export async function setAllVariants(db: Knex, values: Partial<Record<VariantKey, boolean>>): Promise<void> {
  for (const v of VARIANTS) {
    const val = values[v.key];
    if (val !== undefined) await setVariant(db, v.key, val);
  }
}

export { config };
