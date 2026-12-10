import { afterEach, describe, expect, it } from 'vitest';
import { Client, createLobby, expectOk, startServer } from './harness';
import { VIDEO_START_LIMIT, VIDEO_STOP_LIMIT, enforceVideoLimit, resetVideoState } from '../../src/server/video';

/** A stand-in for Daily's API: records calls, reports `minutes` used this month. */
function fakeDaily(minutes: number) {
  const calls: { method: string; path: string; body: any }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://api.daily.co/v1', '');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init.method ?? 'GET', path, body });
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
    if (path.startsWith('/meetings')) return ok({ data: [{ id: 'm1', duration: minutes * 60, max_participants: 1, ongoing: false }] });
    if (path === '/rooms' && init.method === 'POST') return ok({ url: `https://x.daily.co/${body.name}`, config: { exp: body.properties.exp } });
    if (path === '/meeting-tokens') return ok({ token: 'tok-' + body.properties.user_id });
    if (init.method === 'DELETE') return ok({ deleted: true });
    return new Response('{}', { status: 404 });
  }) as typeof globalThis.fetch;
  return { calls, cfg: { apiKey: 'test', fetch } };
}

let srv: Awaited<ReturnType<typeof startServer>> | null = null;
const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await srv?.server.close();
  srv = null;
  resetVideoState();
});

const pass = (code: string, token: string | null) =>
  fetch(`${srv!.base}/api/rooms/${code}/video`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: '{}' });

async function videoLobby(minutes: number) {
  const d = fakeDaily(minutes);
  srv = await startServer(undefined, { video: d.cfg });
  const l = await createLobby(srv.base, 5);
  clients.push(l.host, ...l.players.map((p) => p.client));
  return { d, l };
}

describe('video call passes', () => {
  it('off unless the server has a key and the host switched it on for an online game', async () => {
    srv = await startServer();
    const l = await createLobby(srv.base, 5);
    clients.push(l.host, ...l.players.map((p) => p.client));
    expect((await pass(l.code, l.players[0].token)).status).toBe(503);
  });

  it('gives seated players a pass named after their seat; refuses strangers and games without video', async () => {
    const { d, l } = await videoLobby(100);
    expect((await pass(l.code, l.players[0].token)).status).toBe(409);
    expectOk(await l.host.send({ type: 'update_settings', patch: { playMode: 'online', videoCall: true } }));
    expect((await pass(l.code, null)).status).toBe(401);
    expect((await pass(l.code, 'x'.repeat(43))).status).toBe(401);
    const res = await pass(l.code, l.players[1].token);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe(`https://x.daily.co/unsorted-mafia-${l.code.toLowerCase()}`);
    const tok = d.calls.find((c) => c.path === '/meeting-tokens')!.body.properties;
    expect(tok).toMatchObject({ user_id: l.players[1].id, is_owner: false });
    const room = d.calls.find((c) => c.path === '/rooms')!.body;
    expect(room.privacy).toBe('private');
  });

  it('free-plan guard: no new calls past the start limit; running calls closed past the stop limit', async () => {
    const { l } = await videoLobby(VIDEO_START_LIMIT);
    expectOk(await l.host.send({ type: 'update_settings', patch: { playMode: 'online', videoCall: true } }));
    const res = await pass(l.code, l.players[0].token);
    expect(res.status).toBe(429);
    expect((await res.json()).error.message).toMatch(/free video minutes/);

    resetVideoState();
    const low = fakeDaily(10);
    const { videoPass } = await import('../../src/server/video');
    await videoPass(low.cfg, { code: 'SUN', userId: 'p1', name: 'A', moderator: false, now: Date.now() });
    expect(await enforceVideoLimit(low.cfg, Date.now())).toBe(0);
    const high = fakeDaily(VIDEO_STOP_LIMIT);
    expect(await enforceVideoLimit(high.cfg, Date.now())).toBe(1);
    expect(high.calls.some((c) => c.method === 'DELETE' && c.path === '/rooms/unsorted-mafia-sun')).toBe(true);
  });
});
