import { describe, expect, it } from 'vitest';
import { tileLook, videoRules } from '../../src/shared/video-rules';

const r = (phase: Parameters<typeof videoRules>[0]['phase'], alive = true, silenced = false) => videoRules({ phase, alive, silenced, inGame: phase !== null });

describe('video call rules', () => {
  it('everyone on in the lobby, the Day and at game over', () => {
    for (const ph of [null, 'lobby', 'reveal', 'morning', 'discussion', 'voting', 'verdict', 'game_over'] as const) {
      expect(r(ph)).toMatchObject({ camAllowed: true, micAllowed: true });
    }
  });
  it('Dawn and Night: every camera and mic off, Mafia included (no one can tell who is awake)', () => {
    for (const ph of ['prenight', 'night'] as const) {
      expect(r(ph)).toMatchObject({ camAllowed: false, micAllowed: false });
      expect(tileLook(ph, { alive: true })).toBe('dark');
    }
  });
  it('the eliminated keep their camera but never their mic; greyed for others until game over', () => {
    expect(r('discussion', false)).toMatchObject({ camAllowed: true, micAllowed: false });
    expect(tileLook('discussion', { alive: false })).toBe('out');
    expect(r('game_over', false)).toMatchObject({ micAllowed: true });
    expect(tileLook('game_over', { alive: false })).toBe('live');
  });
  it('silenced players are muted for their Day', () => {
    expect(r('discussion', true, true)).toMatchObject({ camAllowed: true, micAllowed: false });
    expect(r('voting', true, true).micAllowed).toBe(false);
  });
});
