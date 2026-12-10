import { expect, test, type Page } from '@playwright/test';
import { advanceTo, closeMoment, setupTable, superpowerOff } from './helpers';

// A real call through LiveKit. Runs only with the LiveKit keys set (it uses free minutes): fake cameras, 3 phones.
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });
test.skip(!process.env.LIVEKIT_API_KEY, 'needs the LiveKit keys');

const playing = (p: Page) => p.locator('[data-testid="video-tile"] video').evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0).length);

test('real video call: phones see each other; Night turns every camera off; Day brings them back', async ({ browser }) => {
  test.setTimeout(300_000);
  const t = await setupTable(browser, 5, { mafia: 1, villager: 4 }, async (h) => {
    await superpowerOff(h);
    await h.getByRole('radio', { name: /Live on video call/ }).click();
    await expect(h.getByRole('radio', { name: /Live on video call/ })).toHaveAttribute('aria-checked', 'true');
  });
  const three = t.seats.slice(0, 3);
  for (const s of three) await s.page.getByTestId('join-video').click();
  for (const s of three) {
    await expect(s.page.getByTestId('video-tile')).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => playing(s.page), { timeout: 30_000 }).toBe(3);
    await expect(s.page.locator('[data-testid="video-tile"] [aria-label="mic off"]')).toHaveCount(0, { timeout: 20_000 });
  }
  if (process.env.SHOTS) await three[0].page.screenshot({ path: `${process.env.SHOTS}/video-live-day.png` });

  await advanceTo(t, 'Night');
  for (const s of three) {
    await expect(s.page.getByTestId('video-note')).toHaveText(/every camera and mic is off/);
    await expect.poll(() => playing(s.page), { timeout: 15_000 }).toBe(0);
  }
  if (process.env.SHOTS) await three[0].page.screenshot({ path: `${process.env.SHOTS}/video-live-night.png` });

  await advanceTo(t, 'Day');
  for (const s of three) await closeMoment(s.page);
  for (const s of three) await expect.poll(() => playing(s.page), { timeout: 30_000 }).toBe(3);
  // Mics come back too: no tile shows "mic off" in the Day.
  for (const s of three) await expect(s.page.locator('[data-testid="video-tile"] [aria-label="mic off"]')).toHaveCount(0, { timeout: 20_000 });
  if (process.env.SHOTS) await three[1].page.screenshot({ path: `${process.env.SHOTS}/video-live-day2.png` });
  for (const s of three) await s.page.getByRole('button', { name: 'Leave' }).click();
});
