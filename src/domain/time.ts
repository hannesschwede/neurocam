import type { MotionSegment, TimeEstimate } from './types';

/**
 * Pure kinematic motion time estimator: sum(distance / feed).
 * Explicitly excludes acceleration/deceleration, tool change, and spindle ramp-up.
 */
export function estimateMotionTime(motions: MotionSegment[], rapidFeed: number): TimeEstimate {
  if (!Number.isFinite(rapidFeed) || rapidFeed <= 0) {
    throw new Error('Eilgang muss > 0 sein.');
  }

  let cutMinutes = 0;
  let rapidMinutes = 0;
  let cutDistance = 0;
  let rapidDistance = 0;

  for (const m of motions) {
    const dist = Math.hypot(
      m.to[0] - m.from[0],
      m.to[1] - m.from[1],
      m.to[2] - m.from[2],
    );
    const speed = m.kind === 'rapid' ? rapidFeed : m.feed;
    if (!Number.isFinite(dist) || !speed || !Number.isFinite(speed) || speed <= 0) {
      throw new Error('Bewegung ohne gültigen Vorschub.');
    }
    const dt = dist / speed;
    if (m.kind === 'rapid') {
      rapidDistance += dist;
      rapidMinutes += dt;
    } else {
      cutDistance += dist;
      cutMinutes += dt;
    }
  }

  return {
    minutes: cutMinutes + rapidMinutes,
    cutMinutes,
    rapidMinutes,
    cutDistance,
    rapidDistance,
  };
}
