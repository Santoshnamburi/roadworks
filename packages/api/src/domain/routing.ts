/**
 * Routing: decide which officer owns a grievance at each level.
 *
 * Rules live in the `routing_rules` table: `category + package -> officer`.
 * A rule matches on (category, package); a package-specific rule wins over a
 * category-wide rule. The resolution is snapshotted onto the grievance at
 * creation time — later edits to the routing table only affect new grievances.
 *
 * Variant D: at resolution time, if the matched officer is on leave, the
 * grievance goes to their named alternate. The resolution records both names.
 */

import { ROLE_LEVEL, type GrievanceCategory } from './types.js';

export interface RoutingRule {
  id: number;
  category: string | null; // null = fallback rule for a package
  package_id: number;
  level1_user_id: number | null;
  level2_user_id: number | null;
  level3_user_id: number | null;
}

export interface OfficerRef {
  level: 1 | 2 | 3;
  userId: number;
  name: string;
}

export interface LeaveRecord {
  user_id: number;
  from_date: string;
  to_date: string;
  alternate_user_id: number;
  alternate_name: string;
}

export interface RoutingResolution {
  level1: OfficerRef;
  level2: OfficerRef;
  level3: OfficerRef;
  /** Applied Variant D overrides, for the history trail. */
  substitutions: { level: 1 | 2 | 3; fromUserId: number; toUserId: number; toName: string }[];
}

function levelOf(role: string): 1 | 2 | 3 {
  return ROLE_LEVEL[role as 'level1' | 'level2' | 'level3'] as 1 | 2 | 3;
}

/** Pick the best matching rule for (category, package). */
export function matchRule(
  rules: RoutingRule[],
  category: GrievanceCategory,
  packageId: number,
): RoutingRule | undefined {
  return (
    rules.find((r) => r.package_id === packageId && r.category === category) ??
    rules.find((r) => r.package_id === packageId && r.category === null) ??
    rules.find((r) => r.category === category) ??
    rules.find((r) => r.category === null && r.package_id === 0)
  );
}

/**
 * Resolve officers for one level, applying Variant D leave substitution.
 * `leaves` are active leave records for the matched officer.
 */
export function resolveOfficerForLevel(
  level: 1 | 2 | 3,
  userId: number | null,
  name: string,
  leaves: LeaveRecord[],
  nowDate: string,
  substitutions: RoutingResolution['substitutions'],
): OfficerRef {
  if (!userId) {
    throw new Error(`No officer configured for level ${level}`);
  }
  const onLeave = leaves.find(
    (l) => l.user_id === userId && nowDate >= l.from_date && nowDate <= l.to_date,
  );
  if (!onLeave) {
    return { level, userId, name };
  }
  substitutions.push({
    level,
    fromUserId: userId,
    toUserId: onLeave.alternate_user_id,
    toName: onLeave.alternate_name,
  });
  return { level, userId: onLeave.alternate_user_id, name: onLeave.alternate_name };
}

/**
 * Full routing resolution for a grievance raised at `atDate` (IST date).
 * `userIdToName` resolves user ids to display names for the history trail.
 * Throws if a required officer is missing.
 */
export function resolveRouting(
  rules: RoutingRule[],
  leaves: LeaveRecord[],
  category: GrievanceCategory,
  packageId: number,
  atDate: string,
  userIdToName: (userId: number) => string,
): RoutingResolution {
  const rule = matchRule(rules, category, packageId);
  if (!rule) {
    throw new Error(`No routing rule for category=${category} package=${packageId}`);
  }
  const substitutions: RoutingResolution['substitutions'] = [];

  const level1 = resolveOfficerForLevel(1, rule.level1_user_id, nameOf(rule.level1_user_id, userIdToName), leaves, atDate, substitutions);
  const level2 = resolveOfficerForLevel(2, rule.level2_user_id, nameOf(rule.level2_user_id, userIdToName), leaves, atDate, substitutions);
  const level3 = resolveOfficerForLevel(3, rule.level3_user_id, nameOf(rule.level3_user_id, userIdToName), leaves, atDate, substitutions);

  return { level1, level2, level3, substitutions };
}

function nameOf(userId: number | null, userIdToName: (userId: number) => string): string {
  if (userId === null || userId === undefined) return 'Unassigned';
  return userIdToName(userId);
}
