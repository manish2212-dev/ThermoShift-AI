import { isSlotInWorkWindow } from './timeUtils.ts';
import type {
  ProjectState,
  RestrictionTier,
  TierRestrictionRule,
  WorkZone,
} from './types.ts';

export interface ZoneSlotEnvironment {
  tier: RestrictionTier;
  rule: TierRestrictionRule;
  effectiveMaxOccupancy: number;
  inWorkWindow: boolean;
  missingObservation: boolean;
  forecastOnly: boolean;
}

const TIER_SEVERITY: Record<RestrictionTier, number> = {
  Standard: 0,
  Elevated: 1,
  Severe: 2,
  Unverified: 3,
  Suspended: 4,
};

export function resolveZoneSlotPolicy(
  state: ProjectState,
  zoneId: string,
  slot: number
): ZoneSlotEnvironment {
  const zone: WorkZone | undefined = state.zones.find((z) => z.id === zoneId);
  const inWorkWindow = isSlotInWorkWindow(
    slot,
    state.policy.allowedWorkWindowStartHour,
    state.policy.allowedWorkWindowEndHour
  );

  if (!zone || !zone.active) {
    const rule = state.policy.tierRules.Suspended;
    return {
      tier: 'Suspended',
      rule,
      effectiveMaxOccupancy: 0,
      inWorkWindow,
      missingObservation: false,
      forecastOnly: false,
    };
  }

  const matchingObs = state.observations.filter(
    (o) => o.zoneId === zoneId && slot >= o.startSlot && slot < o.endSlot
  );

  if (matchingObs.length === 0) {
    const rule = state.policy.tierRules.Standard;
    return {
      tier: 'Standard',
      rule,
      effectiveMaxOccupancy: zone.maxOccupancy,
      inWorkWindow,
      missingObservation: true,
      forecastOnly: false,
    };
  }

  let selected = matchingObs[0];
  let hasMissingSource = selected.source === 'Missing';
  let hasOnSite = selected.source === 'On-Site Measurement';

  for (const obs of matchingObs) {
    if (obs.source === 'Missing') hasMissingSource = true;
    if (obs.source === 'On-Site Measurement') hasOnSite = true;
    if (TIER_SEVERITY[obs.restrictionTier] > TIER_SEVERITY[selected.restrictionTier]) {
      selected = obs;
    }
  }

  const tier: RestrictionTier = hasMissingSource ? 'Unverified' : selected.restrictionTier;
  const rule = state.policy.tierRules[tier] ?? state.policy.tierRules.Unverified;
  const effectiveMaxOccupancy = Math.floor(zone.maxOccupancy * rule.occupancyMultiplier);

  return {
    tier,
    rule,
    effectiveMaxOccupancy,
    inWorkWindow,
    missingObservation: hasMissingSource,
    forecastOnly: !hasOnSite && !hasMissingSource,
  };
}
