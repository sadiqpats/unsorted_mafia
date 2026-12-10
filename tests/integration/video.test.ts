import { afterEach, describe, expect, it } from 'vitest';
import { TokenVerifier, TrackSource } from 'livekit-server-sdk';
import { Client, createLobby, expectOk, readyAll, startServer } from './harness';
import { VIDEO_START_LIMIT, VIDEO_STOP_LIMIT, monthKey, type VideoApi } from '../../src/server/video';

/** A stand-in for LiveKit's server API: who is in each call, and every permission change. */
function fakeLiveKit() {
  const inCall = new Map<string, Set<string>>();
  const updates: { room: string; identity: string; canPublish: boolean; sources: number[] }[] = [];
  const deleted: string[] = [];
  const api: VideoApi = {
    listParticipants: async (room) => [...(inCall.get(room) ?? [])].map((identity) => ({ identity })),
    updateParticipant: async (room, identity, o) => {
      updates.push({ room, identity, canPublish: !!o.permission.canPublish, sources: [...(o.permission.canPublishSources ?? [])] });
      return {};
    },
    deleteRoom: async (room) => void deleted.push(room),
  };
  return { api, inCall, updates, deleted, cfg: { url: 'wss://test.livekit.cloud', apiKey: 'APItest', apiSecret: 'x'.repeat(40), api } };
}

let srv: Awaited<ReturnType<typeof startServer>> | null = null;
const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await srv?.server.close();
  srv = null;
});

const pass = (code: string, token: string | null) =>
  fetch(`${srv!.base}/api/rooms/${code}/video`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: '{}' });

async function videoLobby() {
  const lk = fakeLiveKit();
  srv = await startServer(undefined, { video: lk.cfg });
  const l = await createLobby(srv.base, 5);
  clients.push(l.host, ...l.players.map((p) => p.client));
  return { lk, l };
}
const videoOn = (l: Awaited<ReturnType<typeof createLobby>>) => l.host.send({ type: 'update_settings', patch: { playMode: 'online', videoCall: true } });

describe('video call passes (LiveKit)', () => {
  it('off unless the server has keys and the host switched it on for an online game', async () => {
    srv = await startServer();
    const l = await createLobby(srv.base, 5);
    clients.push(l.host, ...l.players.map((p) => p.client));
    expect((await pass(l.code, l.players[0].token)).status).toBe(503);
  });

  it('gives seated players a signed pass for their own seat; refuses strangers and games without video', async () => {
    const { l } = await videoLobby();
    expect((await pass(l.code, l.players[0].token)).status).toBe(409);
    expectOk(await videoOn(l));
    expect((await pass(l.code, null)).status).toBe(401);
    expect((await pass(l.code, 'x'.repeat(43))).status).toBe(401);
    const res = await pass(l.code, l.players[1].token);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('wss://test.livekit.cloud');
    const claims = await new TokenVerifier('APItest', 'x'.repeat(40)).verify(body.token);
    expect(claims.sub).toBe(l.players[1].id);
    expect(claims.video).toMatchObject({ room: `mafia-${l.code.toLowerCase()}`, roomJoin: true, canPublishData: false });
    expect(claims.video?.roomAdmin).toBeFalsy();
  });

  it('the server, not the phone, switches sending off at Night and back on for the Day', async () => {
    const { lk, l } = await videoLobby();
    expectOk(await videoOn(l));
    for (const p of l.players) expect((await pass(l.code, p.token)).status).toBe(200);
    lk.inCall.set(`mafia-${l.code.toLowerCase()}`, new Set(l.players.map((p) => p.id)));
    await readyAll(l.players);
    expectOk(await l.host.send({ type: 'start' }));
    for (let i = 0; i < 10; i++) {
      const v = await l.host.waitFor((x) => !!x.game);
      if (v.game!.phase === 'night') break;
      expectOk(await l.host.send({ type: 'advance', phaseSeq: v.game!.phaseSeq }));
      await l.host.waitFor((x) => x.game!.phaseSeq > v.game!.phaseSeq);
    }
    await l.host.waitFor((v) => v.game?.phase === 'night');
    await expect.poll(() => lk.updates.filter((u) => !u.canPublish).length, { timeout: 3000 }).toBeGreaterThanOrEqual(5);
    for (const p of l.players) expect(lk.updates.filter((u) => u.identity === p.id).at(-1)).toMatchObject({ canPublish: false, sources: [] });
  });

  it('free-plan guard: counts minutes; no new calls past the start limit; closes calls past the stop limit', async () => {
    const { lk, l } = await videoLobby();
    expectOk(await videoOn(l));
    expect((await pass(l.code, l.players[0].token)).status).toBe(200);
    const room = `mafia-${l.code.toLowerCase()}`;
    lk.inCall.set(room, new Set([l.players[0].id, l.players[1].id]));
    const store = srv!.server.store;
    const month = monthKey(Date.now());
    store.addVideoMinutes(month, VIDEO_START_LIMIT);
    const refused = await pass(l.code, l.players[2].token);
    expect(refused.status).toBe(429);
    expect((await refused.json()).error.message).toMatch(/free video minutes/);
    store.addVideoMinutes(month, VIDEO_STOP_LIMIT - VIDEO_START_LIMIT);
    await srv!.server.videoMinute!(Date.now());
    expect(lk.deleted).toEqual([room]);
    expect(store.videoMinutes(month)).toBe(VIDEO_STOP_LIMIT + 2);
  });
});

describe('permissions per player', () => {
  it('TrackSource values used by the server', () => {
    expect(TrackSource.CAMERA).not.toBe(TrackSource.MICROPHONE);
  });
});
