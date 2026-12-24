import type { EventTag } from '../../shared/types';

/** Events big enough to deserve a tension build before they are revealed. */
const DRAMATIC = new Set<EventTag>(['superpower', 'kill', 'revive', 'voteout', 'joker', 'win-town', 'win-mafia', 'win-other', 'removed']);

/** The big card moment goes up this many seconds into a phase, while the curtain is still solid. */
export const MOMENT_AT = 1.2;

/** Seconds from a card's entrance to its impact: the knife's cut, the glow, the tape (see .mc-* in index.css). */
export const IMPACT = { killed: 1.15, voted: 1.15, revived: 1.25, silenced: 0.95, tied: 0.9 } as const;
const TAG = { killed: 'kill', voted: 'voteout', revived: 'revive', silenced: 'silence', tied: 'tie' } as const;

/**
 * When each news line of a fresh phase lands (seconds after the phase starts). The sounds, the flash,
 * the cards and the home lights (REVEAL_AT in scripts/lights.mjs) all use these times.
 */
export function revealPlan(entries: { tag?: EventTag }[]) {
  const dramatic = entries.some((e) => e.tag && DRAMATIC.has(e.tag));
  const first = dramatic ? 2.9 : 1.0;
  // A busy night is squeezed so the last line still lands well inside the TV's 8 seconds.
  const step = Math.min(1.6, 4.6 / Math.max(1, entries.length - 1));
  return { dramatic, at: (i: number) => first + i * step, end: first + Math.max(0, entries.length - 1) * step + 1.4 };
}

/** Each card's entrance delay (after the moment goes up at `mountAt`), so its impact lands exactly on its own news line. */
export function cardDelays(news: { tag?: EventTag }[], kinds: (keyof typeof IMPACT)[], mountAt: number): number[] {
  const plan = revealPlan(news);
  const used = new Set<number>();
  let prev = -0.1;
  return kinds.map((kind) => {
    const i = news.findIndex((n, k) => n.tag === TAG[kind] && !used.has(k));
    used.add(i);
    // No line of its own (its wording can be switched off): it simply follows the card before it.
    prev = i < 0 ? prev + 0.45 : Math.max(0, plan.at(i) - mountAt - IMPACT[kind]);
    return prev;
  });
}
