import { expect, test } from 'vitest';
import { cardDelays, IMPACT, MOMENT_AT, revealPlan } from '../../src/client/lib/reveal';

test('every card lands on its own news line, whatever lines sit between them', () => {
  const news = [{ tag: 'superpower' }, { tag: 'kill' }, { tag: 'kill' }, { tag: 'saved' }, { tag: 'silence' }] as const;
  const kinds = ['killed', 'killed', 'silenced'] as const;
  const plan = revealPlan([...news]);
  const d = cardDelays([...news], [...kinds], MOMENT_AT);
  [1, 2, 4].forEach((line, i) => expect(MOMENT_AT + d[i] + IMPACT[kinds[i]]).toBeCloseTo(plan.at(line)));
});

test('a busy night still finishes inside the TV’s 8 seconds; a card without a line follows the one before', () => {
  const news = [{ tag: 'kill' }, { tag: 'kill' }, { tag: 'saved' }, { tag: 'revive' }, { tag: 'silence' }, { tag: 'silence' }] as const;
  expect(revealPlan([...news]).at(5)).toBeLessThan(MOMENT_AT + 7);
  const [a, b] = cardDelays([{ tag: 'kill' }], ['killed', 'silenced'], MOMENT_AT);
  expect(b).toBeCloseTo(a + 0.45);
});
