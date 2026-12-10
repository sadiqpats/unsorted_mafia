import type { Phase } from './types';

/**
 * What the game allows your camera and mic to do right now, in an online game's video call.
 *
 * Dawn and Night: every camera and mic is off, for everyone, the Mafia included. A Mafia-only video
 * at Night would give the Mafia away: anyone could see whose camera is still sending. The Mafia keep
 * their private text chat instead.
 * The eliminated: camera stays on (greyed for others), mic stays off for the rest of the game.
 * Silenced players: mic off for that Day.
 * Game over and the lobby: everyone on.
 */
export interface VideoRules {
  camAllowed: boolean;
  micAllowed: boolean;
  /** Short line shown over the call, or null. */
  note: string | null;
}

const DARK = new Set<Phase | 'lobby'>(['prenight', 'night']);

export function videoRules(input: { phase: Phase | null; alive: boolean; silenced: boolean; inGame: boolean }): VideoRules {
  const phase = input.phase ?? 'lobby';
  if (DARK.has(phase)) {
    return { camAllowed: false, micAllowed: false, note: phase === 'night' ? 'Night — every camera and mic is off.' : 'Dawn — every camera and mic is off.' };
  }
  if (phase === 'game_over' || phase === 'lobby' || !input.inGame) return { camAllowed: true, micAllowed: true, note: null };
  if (!input.alive) return { camAllowed: true, micAllowed: false, note: 'You’re out — your mic stays off. Watch quietly.' };
  if (input.silenced && (phase === 'morning' || phase === 'discussion' || phase === 'voting' || phase === 'verdict')) {
    return { camAllowed: true, micAllowed: false, note: 'You’re silenced today — your mic is off.' };
  }
  return { camAllowed: true, micAllowed: true, note: null };
}

/** How another player's tile looks: dead players greyed, everyone hidden at Dawn and Night. */
export function tileLook(phase: Phase | null, player: { alive: boolean } | undefined): 'live' | 'out' | 'dark' {
  if (DARK.has(phase ?? 'lobby')) return 'dark';
  if (player && !player.alive && phase !== 'game_over') return 'out';
  return 'live';
}
