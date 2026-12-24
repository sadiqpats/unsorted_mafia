import { roleAlignment } from '../../shared/roles';
import type { Settings } from '../../shared/settings';
import type { ClientView, PublicPlayer } from '../../shared/view-types';
import { cardDelays, IMPACT } from './reveal';

/**
 * The game-over reveal, in the same order on the TV, every phone and the home lights:
 * a suspense beat ("And the Mafia were…"), then the Mafia (with the Godfather), then the
 * neutral characters, then the Town — first the special characters, then the villagers — and
 * only then the winner. Times are seconds after the game ends (the "The End" curtain takes the
 * first 2.2 s). When a night kill or a vote ended the game, all of it waits `lead` seconds while the town
 * first learns who died.
 */
export type FinaleGroupKey = 'mafia' | 'neutral' | 'special' | 'villager';
export type FinaleGroup = { key: FinaleGroupKey; title: string; players: PublicPlayer[]; start: number };
export type Finale = { /** A vote (not a night kill) ended the game. */ byVote: boolean; lead: number; victimAt: number[]; suspenseAt: number; groups: FinaleGroup[]; cardAt: Map<string, number>; end: number };

/** Keep in step with FIN in scripts/lights.mjs. */
export const FINALE = { suspenseAt: 2.2, suspenseFor: 2.0, head: 0.3, mafiaStep: 0.9, neutralStep: 0.5, specialStep: 0.35, villagerStep: 0.15, groupGap: 0.6, tail: 1.0 };

export function finaleGroupOf(p: PublicPlayer, settings: Settings): FinaleGroupKey {
  const a = p.revealedRoleId ? roleAlignment(p.revealedRoleId, settings) : 'good';
  if (a === 'mafia' || a === 'evil') return 'mafia';
  if (a === 'neutral') return 'neutral';
  return p.revealedRoleId === 'villager' || !p.revealedRoleId ? 'villager' : 'special';
}

/** The news lines of the last phase, without the result itself (it waits for the last card). */
export const finaleNews = (view: ClientView) => (view.game?.news ?? []).filter((n) => !n.tag?.startsWith('win-'));

/** How long the last victim's card stays up after the knife. Keep in step with scripts/lights.mjs. */
const VICTIM_HOLD = 2.6;

export function finale(view: ClientView): Finale {
  const { players, settings } = view;
  const news = finaleNews(view);
  const byVote = news.some((n) => n.tag === 'voteout');
  const shown = byVote || news.some((n) => n.tag === 'kill') ? (view.game?.finalVictims ?? []) : []; // not when the host ended it
  const victimAt = cardDelays(news, shown.map(() => (byVote ? 'voted' : 'killed')), 0);
  const lead = victimAt.length ? victimAt[victimAt.length - 1] + IMPACT.killed + VICTIM_HOLD : 0;
  const by = (k: FinaleGroupKey) => players.filter((p) => finaleGroupOf(p, settings) === k);
  // The Godfather last in the Mafia line, so the members come first.
  const mafia = by('mafia').sort((a, b) => Number(a.revealedRoleId === 'godfather') - Number(b.revealedRoleId === 'godfather'));
  const cardAt = new Map<string, number>();
  const groups: FinaleGroup[] = [];
  let t = lead + FINALE.suspenseAt + FINALE.suspenseFor;
  const add = (key: FinaleGroupKey, title: string, list: PublicPlayer[], step: number) => {
    if (!list.length) return;
    groups.push({ key, title, players: list, start: t });
    list.forEach((p, i) => cardAt.set(p.id, t + FINALE.head + i * step));
    t += FINALE.head + list.length * step + FINALE.groupGap;
  };
  add('mafia', 'The Mafia', mafia, FINALE.mafiaStep);
  add('neutral', 'Neutral', by('neutral'), FINALE.neutralStep);
  add('special', 'Special powers', by('special'), FINALE.specialStep);
  add('villager', 'Villagers', by('villager'), FINALE.villagerStep);
  return { byVote, lead, victimAt, suspenseAt: lead + FINALE.suspenseAt, groups, cardAt, end: t + FINALE.tail };
}
