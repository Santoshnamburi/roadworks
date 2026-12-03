export type Role = 'contractor' | 'level1' | 'level2' | 'level3' | 'admin';

export const ROLE_LEVEL: Record<'level1' | 'level2' | 'level3', number> = {
  level1: 1,
  level2: 2,
  level3: 3,
};

export const STATUSES = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Awaiting contractor',
  'Resolved',
  'Closed',
  'Reopened',
  'Breached',
] as const;

export type GrievanceStatus = (typeof STATUSES)[number];

export const CATEGORIES = [
  'Payment delay',
  'RFI or inspection delay',
  'Drawing approval delay',
  'Land or site hindrance',
  'Utility shifting',
  'Extension of time',
  'Other',
] as const;

export type GrievanceCategory = (typeof CATEGORIES)[number];

/** Status transitions that the application allows. */
export const VALID_TRANSITIONS: Record<GrievanceStatus, GrievanceStatus[]> = {
  Submitted: ['Acknowledged', 'Awaiting contractor'],
  Acknowledged: ['Under review', 'Resolved', 'Awaiting contractor'],
  'Under review': ['Awaiting contractor', 'Resolved'],
  'Awaiting contractor': ['Under review', 'Resolved'],
  Resolved: ['Closed', 'Reopened'],
  Closed: [],
  Reopened: ['Acknowledged', 'Under review', 'Awaiting contractor', 'Resolved', 'Breached'],
  Breached: [],
};

export function isValidTransition(from: GrievanceStatus, to: GrievanceStatus): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}
