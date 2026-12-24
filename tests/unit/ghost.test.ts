import { describe, expect, it } from 'vitest';
import { finale } from '../../src/client/lib/finale';
import { buildView } from '../../src/server/views';
import { computeAwards } from '../../src/shared/awards';
import { ghostGuess, hostEliminate, hostEndGame } from '../../src/shared/engine';
import { setup } from './helpers';

const V = 'villager';
const none = new Set<string>();

describe('ghost guesses', () => {
  const table = (patch = {}) => setup(['mafia', 'mafia', 'godfather', 'doctor', V, V, V, V, V, V], patch);

  it('every dead player gets the same panel (the dead Mafia too), and nobody else ever sees a guess', () => {
    const g = table();
    for (const i of [0, 2, 4]) hostEliminate(g.room, `p${i}`, 1);
    const ghost = (i: number) => buildView(g.room, { kind: 'player', playerId: `p${i}` }, none, 1).me!.ghost;
    expect(ghost(0)).toEqual({ picks: [], max: 2 });
    expect(ghost(2)).toEqual(ghost(0));
    expect(ghost(4)).toEqual(ghost(0));
    expect(ghost(5)).toBeNull();
    ghostGuess(g.room, 'p4', ['p0', 'p1'], 5);
    expect(ghost(4)!.picks).toEqual(['p0', 'p1']);
    for (const v of [{ kind: 'public' }, { kind: 'host' }, { kind: 'player', playerId: 'p5' }, { kind: 'player', playerId: 'p0' }] as const) {
      expect(JSON.stringify(buildView(g.room, v, none, 6))).not.toMatch(/ghostGuesses|"picks":\["p0"/);
    }
  });

  it('refuses the living, too many names, yourself, strangers, and games where the dead see every role', () => {
    const g = table();
    expect(() => ghostGuess(g.room, 'p4', ['p0'], 1)).toThrow(/eliminated/);
    hostEliminate(g.room, 'p4', 1);
    for (const bad of [['p0', 'p1', 'p2'], ['p4'], ['nobody']]) expect(() => ghostGuess(g.room, 'p4', bad, 1)).toThrow(/possible/);
    const open = table({ deadCanSeeRoles: true });
    hostEliminate(open.room, 'p4', 1);
    expect(() => ghostGuess(open.room, 'p4', ['p0'], 1)).toThrow(/already see/);
    expect(buildView(open.room, { kind: 'player', playerId: 'p4' }, none, 1).me!.ghost).toBeNull();
  });

  it('Best ghost = most Mafia named, first to lock in wins a tie; the Mafia, the Godfather and zero hits never win', () => {
    const g = table();
    for (const i of [0, 2, 4, 5, 6]) hostEliminate(g.room, `p${i}`, 1);
    const best = () => computeAwards(g.room).find((a) => a.key === 'ghost');
    ghostGuess(g.room, 'p0', ['p1'], 1);
    ghostGuess(g.room, 'p2', ['p0', 'p1'], 1);
    ghostGuess(g.room, 'p4', ['p7'], 2);
    expect(best()).toBeUndefined();
    ghostGuess(g.room, 'p5', ['p1', 'p7'], 9);
    ghostGuess(g.room, 'p6', ['p1'], 8);
    expect(best()!.playerId).toBe('p6');
    ghostGuess(g.room, 'p5', ['p0', 'p1'], 10);
    expect(best()).toMatchObject({ playerId: 'p5', detail: 'Named 2 of 2 Mafia from beyond' });
    hostEndGame(g.room, 11);
    expect(() => ghostGuess(g.room, 'p5', ['p1'], 12)).toThrow();
  });
});

describe('a night kill that ends the game', () => {
  it('opens the finale with the victim; a vote or a host ending does not', () => {
    const night = setup(['mafia', 'mafia', V, V, V], { mafiaWin: 'parity' });
    night.goToNight();
    night.act(0, 'mafia_kill', 2);
    night.act(1, 'mafia_kill', 2);
    night.advance();
    expect(night.room.game!.phase).toBe('game_over');
    const v = buildView(night.room, { kind: 'public' }, none, 1);
    expect(v.game!.finalVictims).toEqual(['p2']);
    const f = finale(v);
    expect(f.victimAt[0]).toBeCloseTo(1.75); // the knife lands on the kill's sound (2.9 s)
    expect(f.suspenseAt).toBeCloseTo(f.lead + 2.2);
    expect(f.lead).toBeGreaterThan(5);

    const host = setup(['mafia', V, V, V, V, V]);
    host.goToNight();
    host.act(0, 'mafia_kill', 1);
    host.advance();
    hostEndGame(host.room, 1);
    const h = buildView(host.room, { kind: 'public' }, none, 1);
    expect(h.game!.finalVictims).toEqual([]);
    expect(finale(h).suspenseAt).toBe(2.2);
  });
});
