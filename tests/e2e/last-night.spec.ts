import { expect, test } from '@playwright/test';
import { advanceTo, closeMoment, newPhone, nightAct, revealAndAck, setupTable, skipRest, vote } from './helpers';

test('ghosts guess the Mafia, and a night kill that ends the game shows the victim before The End', async ({ browser }) => {
  test.setTimeout(400_000);
  const t = await setupTable(browser, 5, { mafia: 1, godfather: 0, doctor: 0, detective: 0, villager: 4 });
  const tv = await newPhone(browser);
  await tv.setViewportSize({ width: 1280, height: 720 });
  await tv.goto(`/tv/${t.code}`);
  for (const s of t.seats) await revealAndAck(s);
  const m = t.byRole('Mafia')[0];
  const v = t.byRole('Villager');
  const kill = async (name: string) => {
    await nightAct(m, 'mafia_kill', name);
    await skipRest(t, new Set([m.name]));
  };
  for (const i of [0, 1, 2]) {
    // Night 1 starts by itself once everyone has seen their card.
    if (i) await advanceTo(t, 'Night');
    else await expect(t.host.getByTestId('host-phase')).toHaveText('Night', { timeout: 60_000 });
    if (i === 1) {
      // The first victim, now a ghost, names the Mafia from the other side.
      const ghost = v[0].page;
      await closeMoment(ghost);
      await ghost.getByRole('button', { name: /Guess the Mafia/ }).click();
      await ghost.getByTestId('ghost-guess').getByRole('button', { name: m.name, exact: true }).click();
      if (process.env.SHOTS) await ghost.screenshot({ path: `${process.env.SHOTS}/ghost.png`, fullPage: true });
      await ghost.getByRole('button', { name: 'Lock in my guess' }).click();
      await expect(ghost.getByRole('button', { name: /Guess locked in/ })).toBeVisible();
    }
    await kill(v[i].name);
    if (i < 2) await expect(t.host.getByTestId('host-phase')).toHaveText('Day', { timeout: 60_000 });
  }
  // 1 Mafia against 1 other: the Mafia win at night. The victim's card first (no role on it), then the finale.
  for (const p of [tv, v[3].page]) {
    const card = p.getByTestId('final-victims').getByTestId('moment-card');
    await expect(card).toHaveCount(1, { timeout: 20_000 });
    await expect(card).toHaveAttribute('data-player', v[2].name);
    await expect(card).not.toContainText('Villager');
  }
  if (process.env.SHOTS)
    for (let i = 0; i < 9; i++) {
      await Promise.all([tv.screenshot({ path: `${process.env.SHOTS}/last-tv-${i}.png` }), v[3].page.screenshot({ path: `${process.env.SHOTS}/last-ph-${i}.png` })]);
      await tv.waitForTimeout(900);
    }
  await expect(tv.getByTestId('final-victims')).toBeHidden({ timeout: 20_000 });
  await expect(tv.getByTestId('tv-awards')).toContainText('Best ghost');
  await expect(tv.getByTestId('tv-awards')).toContainText(v[0].name);
});

test('a vote that ends the game shows the count and who was voted out, then the finale', async ({ browser }) => {
  const t = await setupTable(browser, 5, { mafia: 1, villager: 4 });
  const tv = await newPhone(browser);
  await tv.setViewportSize({ width: 1280, height: 720 });
  await tv.goto(`/tv/${t.code}`);
  for (const s of t.seats) await revealAndAck(s);
  await advanceTo(t, 'Vote');
  const m = t.byRole('Mafia')[0];
  const v = t.byRole('Villager');
  for (const s of [m, ...v]) {
    await closeMoment(s.page);
    await vote(s, s === m ? v[0].name : m.name).catch((e) => {
      if (s !== v[3]) throw e; // the last vote ends the game: its phone has already moved on
    });
  }
  for (const p of [tv, v[1].page]) {
    const last = p.getByTestId('final-victims');
    await expect(last).toContainText('The town has spoken', { timeout: 20_000 });
    await expect(last.getByTestId('vote-count').locator('.vc-row').first()).toContainText(m.name);
    await expect(last.getByTestId('moment-card')).toHaveAttribute('data-player', m.name);
    await expect(last).toContainText('Voted out');
  }
  // The phone's finale covers the Game Over page from its first frame (a fade-in would show who won).
  const first = await v[1].page.locator('.fs').evaluate((el) => el.getAnimations().map((x) => (x.effect as KeyframeEffect).getKeyframes()[0].opacity));
  expect(first).toEqual(['1']);
  await tv.waitForTimeout(1200);
  if (process.env.SHOTS) await Promise.all([tv.screenshot({ path: `${process.env.SHOTS}/lastvote-tv.png` }), v[1].page.screenshot({ path: `${process.env.SHOTS}/lastvote-ph.png` })]);
  await expect(tv.getByTestId('final-victims')).toBeHidden({ timeout: 20_000 });
  await expect(tv.getByTestId('tv-finale')).toContainText('Town', { timeout: 30_000 });
});
