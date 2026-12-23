import { expect, test, type Page } from '@playwright/test';
import { advanceTo, nightAct, revealAndAck, setupTable, skipRest, superpowerOff, vote } from './helpers';

/** Watches every painted frame: the news must never be on screen without the curtain or the big moment over it. */
const watchForSpoilers = (p: Page) =>
  p.evaluate(() => {
    const w = window as unknown as { __bare: number; __seen: number };
    w.__bare = w.__seen = 0;
    const from = performance.now();
    let start = 0;
    const tick = () => {
      if (/was killed|has eliminated/.test(document.querySelector('#root')!.textContent ?? '')) {
        start ||= performance.now();
        w.__seen++;
        const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        if (!top?.closest('.phase-curtain, .moments')) w.__bare++;
      }
      if (performance.now() - (start || from) < (start ? 4500 : 60_000)) requestAnimationFrame(tick);
    };
    tick();
  });
const spoilers = (p: Page) => p.evaluate(() => { const w = window as unknown as { __bare: number; __seen: number }; return { seen: w.__seen > 0, bare: w.__bare }; });

test('transitions: the first deal gets its curtain, no screen gives the news away early, menus close on an outside tap', async ({ browser }) => {
  const t = await setupTable(browser, 6, { mafia: 1, doctor: 1, villager: 4 }, async (host) => {
    await superpowerOff(host);
    await host.getByRole('radio', { name: /Online/ }).click();
    await host.evaluate(() => new MutationObserver(() => document.querySelector('.curtain-reveal') && ((window as any).__dealt = true)).observe(document.body, { childList: true, subtree: true }));
  });
  expect(await t.host.evaluate(() => !!(window as any).__dealt)).toBe(true);
  const [victim, out, phone] = t.byRole('Villager');
  await phone.page.setViewportSize({ width: 360, height: 640 });
  const tv = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await tv.goto(`/tv/${t.code}`);
  for (const s of t.seats) await revealAndAck(s);
  await expect(t.host.getByTestId('host-phase')).toHaveText('Night');

  await nightAct(t.byRole('Mafia')[0], 'mafia_kill', victim.name);
  for (const p of [phone.page, tv]) await watchForSpoilers(p);
  await skipRest(t, new Set([t.byRole('Mafia')[0].name]));
  await phone.page.waitForTimeout(4800);
  for (const p of [phone.page, tv]) expect(await spoilers(p)).toEqual({ seen: true, bare: 0 });

  // Tapping the moment away brings back the page, scrolled to the top.
  await phone.page.locator('.moments').click();
  await expect(phone.page.locator('.moments')).toHaveCount(0);
  expect(await phone.page.evaluate(() => scrollY)).toBe(0);

  const prefs = phone.page.getByRole('button', { name: /^Display/ });
  await prefs.click();
  await expect(prefs).toHaveAttribute('aria-expanded', 'true');
  await phone.page.mouse.click(20, 500);
  await expect(prefs).toHaveAttribute('aria-expanded', 'false');

  await advanceTo(t, 'Vote');
  await phone.page.waitForTimeout(2500);
  const alive = await t.alive();
  for (const s of alive.slice(1)) await vote(s, s === out ? phone.name : out.name);
  for (const p of [phone.page, tv]) await watchForSpoilers(p);
  await vote(alive[0], alive[0] === out ? phone.name : out.name);
  await phone.page.waitForTimeout(1500);
  expect((await spoilers(phone.page)).bare).toBe(0);
});
