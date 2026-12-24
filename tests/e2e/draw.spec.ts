import { expect, test, type Page } from '@playwright/test';
import { newPhone } from './helpers';

const shot = async (p: Page, name: string) => {
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/draw-${name}.png`, fullPage: true });
};

test('Draw the Imposter: host code, host picks the imposters, hint, pass the phone round, vote, last chance, reveal, scores, everyone round, add a player, stop', async ({ browser }) => {
  const p = await newPhone(browser);
  await p.goto('/');
  await p.getByRole('link', { name: /Draw the Imposter/ }).click();
  await p.getByPlaceholder('Only the host knows it').fill('wrong');
  await p.getByRole('button', { name: 'Continue' }).click();
  await expect(p.getByText('That host code is not correct.')).toBeVisible();
  await p.getByPlaceholder('Only the host knows it').fill('e2e-host-code');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('button', { name: 'One fewer' }).click();
  await p.getByRole('button', { name: 'One fewer' }).click();
  await expect(p.getByTestId('draw-count')).toHaveText('4');
  await p.getByRole('radio', { name: /Quirky/ }).click();
  // The host only runs this game, so they choose how many imposters (1 to start).
  await p.getByText('I’m playing too', { exact: true }).click();
  await expect(p.getByRole('radio', { name: /I choose/ })).toHaveAttribute('aria-checked', 'true');
  await expect(p.getByRole('radio', { name: '1', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(p.getByRole('radio', { name: '4', exact: true })).toBeDisabled(); // 4 of 4 would be everyone
  // Names are asked for up front: starting without them takes a second, deliberate tap.
  await p.getByLabel('Name of player 1').fill('Asha');
  await p.getByRole('button', { name: 'Start round 1' }).click();
  await expect(p.getByRole('alert')).toContainText('3 players have no name yet');
  for (const [i, n] of ['Ravi', 'Meera', 'Kabir'].entries()) await p.getByLabel(`Name of player ${i + 2}`).fill(n);
  await shot(p, 'setup');
  await p.getByRole('button', { name: 'Start round 1' }).click();
  const names = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya'];
  // Round 1: exactly one imposter, who gets a hint; the other three see the same word.
  const words: string[] = [];
  let imposters = 0;
  let imposter = -1;
  const sizes = new Set<string>();
  for (let i = 1; i <= 4; i++) {
    await expect(p.getByTestId('draw-pass')).toContainText(names[i - 1]);
    await p.getByRole('button', { name: /show my word/ }).click();
    // Same paper for everyone: its size must not give the imposter away.
    sizes.add(await p.locator('.paper-secret').evaluate((e: HTMLElement) => `${e.offsetWidth}x${e.offsetHeight}`));
    await expect(p.getByRole('link', { name: /Back to all games/ })).toHaveCount(0);
    if (await p.getByText('You are the IMPOSTER').isVisible()) {
      imposters++;
      imposter = i - 1;
      await shot(p, 'imposter');
      await expect(p.getByTestId('draw-hint')).toContainText('Hint:');
    } else if (words.length < 3) await shot(p, 'word');
    if (await p.getByTestId('draw-word').isVisible()) words.push((await p.getByTestId('draw-word').innerText()).trim());
    await p.getByRole('button', { name: /hide & pass/ }).click();
  }
  expect(imposters).toBe(1);
  expect(new Set(words).size).toBe(1);
  expect(sizes.size).toBe(1);
  // Everyone votes for the imposter (who votes for someone else); nobody can vote for themselves.
  await p.getByRole('button', { name: /Start the vote/ }).click();
  for (let i = 0; i < 4; i++) {
    await expect(p.getByTestId('draw-vote')).toContainText(`${i + 1} of 4`);
    await expect(p.getByRole('radio')).toHaveCount(3);
    if (!i) await shot(p, 'vote');
    await p.getByRole('radio', { name: names[i === imposter ? (imposter + 1) % 4 : imposter], exact: true }).click();
    await p.getByRole('button', { name: /Lock my vote/ }).click();
  }
  // Caught: the word stays off the screen until the last guess is settled.
  await expect(p.getByTestId('draw-chance')).toContainText(names[imposter]);
  await expect(p.getByText(words[0])).toHaveCount(0);
  await shot(p, 'chance');
  await p.getByRole('button', { name: /Wrong/ }).click();
  await expect(p.getByTestId('draw-verdict')).toContainText('Caught!');
  await expect(p.getByTestId('draw-scores').getByText('+1')).toHaveCount(3);
  await p.waitForTimeout(3500);
  await shot(p, 'reveal');
  // A reload never adds the points twice.
  await p.reload();
  await expect(p.getByTestId('draw-scores').locator('b', { hasText: '1' })).toHaveCount(3);
  await expect(p.getByTestId('draw-reveal')).toContainText(words[0]);
  await expect(p.getByTestId('draw-reveal')).toContainText('The imposter was');
  // A late arrival joins, and round 2 has five players — all of them imposters.
  await p.getByRole('button', { name: 'Next round →' }).click();
  await p.getByLabel('New player’s name').fill('Zoya');
  await p.getByRole('button', { name: '+ Add a player' }).click();
  await p.getByRole('radio', { name: 'Everyone' }).click();
  await shot(p, 'next');
  await p.getByRole('button', { name: 'Start round 2' }).click();
  await expect(p.getByText('Round 2')).toBeVisible();
  await expect(p.getByText('👥 5')).toBeVisible();
  for (let i = 1; i <= 5; i++) {
    await expect(p.getByTestId('draw-pass')).toContainText(names[i - 1]);
    await p.getByRole('button', { name: /show my word/ }).click();
    await expect(p.getByText('You are the IMPOSTER')).toBeVisible();
    await p.getByRole('button', { name: /hide & pass/ }).click();
  }
  await p.getByRole('button', { name: 'Skip the vote and reveal' }).click();
  await expect(p.getByTestId('draw-reveal')).toContainText('Everyone was the imposter!');
  await p.getByRole('button', { name: 'Next round →' }).click();
  await p.getByLabel('New player’s name').fill('Kabir');
  await p.getByRole('button', { name: '+ Add a player' }).click();
  await expect(p.getByText('👥 6')).toBeVisible();
  await p.getByRole('radio', { name: '1', exact: true }).click();
  await p.getByRole('button', { name: 'Start round 3' }).click();
  await expect(p.getByText('Round 3')).toBeVisible();
  // A reload keeps the game going, and never reopens on someone's secret word.
  await p.getByRole('button', { name: /show my word/ }).click();
  await expect(p.getByTestId('draw-peek')).toBeVisible();
  await p.reload();
  await expect(p.getByText('Round 3')).toBeVisible();
  await expect(p.getByTestId('draw-pass')).toBeVisible();
  await p.getByRole('button', { name: 'Stop game' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Stop' }).click();
  await expect(p.getByRole('button', { name: 'Start round 1' })).toBeVisible();
  await expect(p.getByLabel('Name of player 5')).toHaveValue('Zoya'); // the same table is ready to go again
  await p.evaluate(() => ((window as any).__CARD_HIDE_MS = 900)); // left open, the paper covers itself
  await p.getByRole('button', { name: 'Start round 1' }).click();
  await p.getByRole('button', { name: /show my word/ }).click();
  await expect(p.getByTestId('draw-cover')).toBeVisible();
  await expect(p.getByTestId('draw-word')).toHaveCount(0);
  await p.getByTestId('draw-cover').click();
  await expect(p.getByTestId('draw-cover')).toHaveCount(0);
});
