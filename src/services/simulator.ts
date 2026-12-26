import { config } from '../config.js';

export const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type Stage = (typeof STAGES)[number] | 'CANCELLED';

/**
 * Lazy order simulator: the lifecycle is a PURE FUNCTION of (placed_at, now, prep, travel, speed).
 * No worker, cron or in-memory timer → survives restarts, scales horizontally, and can't drift or get stuck.
 *
 *   sim-minute  0────1────2──────────prep──────────prep+travel
 *               PLACED ACCEPTED  PREPARING   OUT_FOR_DELIVERY   DELIVERED
 *
 * DELIVERED lands exactly at the promised ETA (= prep + travel). `simSpeed` compresses time for demos.
 */
export function stageBounds(prepMin: number, travelMin: number) {
  const prepEnd = Math.max(prepMin, 3);
  return [
    { stage: 'PLACED' as const, from: 0 },
    { stage: 'ACCEPTED' as const, from: 1 },
    { stage: 'PREPARING' as const, from: 2 },
    { stage: 'OUT_FOR_DELIVERY' as const, from: prepEnd },
    { stage: 'DELIVERED' as const, from: prepEnd + travelMin },
  ];
}

export interface OrderRow { placed_at: Date | string; prep_min: number; travel_min: number; cancelled_at: Date | string | null }

export function orderStatus(o: OrderRow, nowMs = Date.now()) {
  const placed = new Date(o.placed_at).getTime();
  const bounds = stageBounds(o.prep_min, o.travel_min);
  const simElapsed = ((nowMs - placed) / 60000) * config.simSpeed;
  const at = (simMin: number) => new Date(placed + (simMin / config.simSpeed) * 60000).toISOString();
  const timeline = bounds.map((b) => ({ stage: b.stage as Stage, at: at(b.from), reached: simElapsed >= b.from }));
  const total = bounds[4].from;

  if (o.cancelled_at) {
    return { status: 'CANCELLED' as Stage, timeline, eta_minutes_remaining: 0, progress: 0, simulation_speed: config.simSpeed, next_update_in_sec: null as number | null };
  }
  let idx = 0;
  bounds.forEach((b, i) => { if (simElapsed >= b.from) idx = i; });
  const next = bounds[idx + 1];
  return {
    status: bounds[idx].stage as Stage,
    timeline,
    eta_minutes_remaining: Math.max(0, Math.ceil(total - simElapsed)),
    progress: Math.min(1, simElapsed / total),
    simulation_speed: config.simSpeed,
    next_update_in_sec: next ? Math.max(0, Math.ceil(((next.from - simElapsed) / config.simSpeed) * 60)) : null,
  };
}

/** Cancellation is only possible before the kitchen starts cooking. */
export const cancellable = (status: Stage) => status === 'PLACED' || status === 'ACCEPTED';
