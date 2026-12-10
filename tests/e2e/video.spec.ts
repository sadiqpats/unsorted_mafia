import { expect, test } from '@playwright/test';
import { createRoom, joinRoom } from './helpers';

// The test server has no Daily key, so this checks the game side: the host's switch, the panel on every
// phone, and a clear message instead of a broken call. The call itself is checked with a real key.
test('video call (try-out): the host picks “Live on video call”; every phone gets the panel', async ({ browser }) => {
  test.setTimeout(120_000);
  const { host, code } = await createRoom(browser, 5);
  const video = host.getByRole('radio', { name: /Live on video call/ });
  const p = await joinRoom(browser, code, 'Asha');
  await expect(p.getByTestId('video-dock')).toHaveCount(0);
  await video.click();
  await expect(video).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByRole('radio', { name: /Online/ })).toHaveAttribute('aria-checked', 'false');
  await expect(p.getByTestId('video-dock')).toBeVisible();
  const errors: string[] = [];
  p.on('console', (m) => m.type() === 'error' && !/503/.test(m.text()) && errors.push(m.text()));
  if (!process.env.LIVEKIT_API_KEY) {
    await p.getByTestId('join-video').click();
    await expect(p.getByRole('alert')).toHaveText('Video calls are not set up on this server yet.');
  }
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/video-dock.png` });
  await p.getByRole('button', { name: 'Hide the video call' }).click();
  await expect(p.getByTestId('join-video')).toBeHidden();
  expect(errors).toEqual([]);
  await host.getByRole('radio', { name: /Online/ }).click(); // plain online: no video
  await expect(p.getByTestId('video-dock')).toHaveCount(0);
});
