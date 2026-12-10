/**
 * Video calls for online games, through LiveKit Cloud (livekit.io).
 * Only the owner has a LiveKit account. Players never sign up: the server hands each seated player a
 * short-lived pass (an access token) into their game room's call.
 * Set on the server (Render → Environment), never in the repo:
 *   LIVEKIT_URL         wss://<project>.livekit.cloud
 *   LIVEKIT_API_KEY     LiveKit Cloud → Settings → API keys
 *   LIVEKIT_API_SECRET
 *
 * The game, not the phones, decides who may send video and sound: the server sets each player's
 * permissions at LiveKit (nobody can send at Dawn and Night; the eliminated and the silenced send
 * video only). A tampered phone can't get around it.
 *
 * Free plan guard: LiveKit's free plan has 5,000 participant-minutes a month. The server counts
 * connected people once a minute; past VIDEO_START_LIMIT no new call starts, past VIDEO_STOP_LIMIT
 * running calls are closed.
 */
import { AccessToken, RoomServiceClient, TrackSource, type ParticipantPermission } from 'livekit-server-sdk';
import type { Room } from '../shared/types';
import { videoRules } from '../shared/video-rules';
import type { Store } from './store';

export interface VideoConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
  /** Tests swap LiveKit's API out. */
  api?: VideoApi;
}

/** The few LiveKit server calls we use. */
export interface VideoApi {
  listParticipants(room: string): Promise<{ identity: string }[]>;
  updateParticipant(room: string, identity: string, options: { permission: Partial<ParticipantPermission> }): Promise<unknown>;
  deleteRoom(room: string): Promise<void>;
}

export const VIDEO_FREE_MINUTES = 5_000;
export const VIDEO_START_LIMIT = 3_800;
export const VIDEO_STOP_LIMIT = 4_850;

export function videoConfigFromEnv(env: NodeJS.ProcessEnv): VideoConfig | null {
  const url = env.LIVEKIT_URL?.trim();
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

export const callRoomName = (code: string) => `mafia-${code.toLowerCase()}`;
export const monthKey = (now: number) => new Date(now).toISOString().slice(0, 7);

export class VideoError extends Error {
  constructor(
    public code: 'video_limit' | 'video_failed',
    message: string,
  ) {
    super(message);
  }
}

/** What one player may send right now, as LiveKit permissions. */
export function permissionFor(room: Room, playerId: string): Partial<ParticipantPermission> {
  const g = room.game;
  const p = room.players.find((x) => x.id === playerId);
  const r = videoRules({
    phase: g?.phase ?? null,
    alive: p?.alive ?? true,
    silenced: !!g && !!p && p.silencedRound === g.round,
    inGame: !!g && !!p,
  });
  const sources = [...(r.camAllowed ? [TrackSource.CAMERA] : []), ...(r.micAllowed ? [TrackSource.MICROPHONE] : [])];
  return { canSubscribe: true, canPublishData: false, canPublish: sources.length > 0, canPublishSources: sources };
}

const signature = (perm: Partial<ParticipantPermission>) => `${perm.canPublish ? 1 : 0}:${(perm.canPublishSources ?? []).join(',')}`;

export class VideoService {
  private api: VideoApi;
  /** Rooms with a call: the permissions last sent to LiveKit per player, and when someone was last in it. */
  private calls = new Map<string, { applied: Map<string, string>; seenAt: number }>();

  constructor(
    private cfg: VideoConfig,
    private store: Store,
  ) {
    this.api = cfg.api ?? new RoomServiceClient(cfg.url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'), cfg.apiKey, cfg.apiSecret);
  }

  usedThisMonth(now: number) {
    return this.store.videoMinutes(monthKey(now));
  }

  hasCall(code: string) {
    return this.calls.has(code);
  }

  /** A pass for one player into their room's call, valid for 6 hours. */
  async pass(room: Room, playerId: string, name: string, now: number) {
    if (this.usedThisMonth(now) >= VIDEO_START_LIMIT) {
      throw new VideoError('video_limit', 'This month’s free video minutes are used up. Play on without video — it comes back on the 1st.');
    }
    const perm = permissionFor(room, playerId);
    const at = new AccessToken(this.cfg.apiKey, this.cfg.apiSecret, { identity: playerId, name, ttl: 6 * 3600 });
    at.addGrant({ room: callRoomName(room.code), roomJoin: true, canSubscribe: true, canPublishData: false, canPublish: perm.canPublish, canPublishSources: perm.canPublishSources ?? [] });
    const call = this.calls.get(room.code) ?? { applied: new Map<string, string>(), seenAt: now };
    call.applied.set(playerId, signature(perm));
    call.seenAt = now;
    this.calls.set(room.code, call);
    return { url: this.cfg.url, token: await at.toJwt() };
  }

  /** After any change in a room: tell LiveKit about players whose permissions changed. */
  async sync(room: Room, force = false) {
    const call = this.calls.get(room.code);
    if (!call) return;
    const changed: [string, Partial<ParticipantPermission>, string][] = [];
    for (const p of room.players) {
      const perm = permissionFor(room, p.id);
      const sig = signature(perm);
      if (force || call.applied.get(p.id) !== sig) changed.push([p.id, perm, sig]);
    }
    if (!changed.length) return;
    for (const [id, , sig] of changed) call.applied.set(id, sig);
    const present = new Set((await this.api.listParticipants(callRoomName(room.code))).map((x) => x.identity));
    await Promise.all(
      changed
        .filter(([id]) => present.has(id))
        .map(([id, perm]) => this.api.updateParticipant(callRoomName(room.code), id, { permission: perm }).catch(() => call.applied.delete(id))),
    );
  }

  /** Once a minute: count minutes, re-apply permissions, close calls past the free limit. */
  async minute(rooms: (code: string) => Room | undefined, now: number) {
    for (const [code, call] of [...this.calls]) {
      const people = await this.api.listParticipants(callRoomName(code)).catch(() => null);
      if (people === null) continue;
      if (people.length) {
        call.seenAt = now;
        this.store.addVideoMinutes(monthKey(now), people.length);
        const room = rooms(code);
        if (room) await this.sync(room, true).catch(() => undefined);
      } else if (now - call.seenAt > 30 * 60_000) {
        this.calls.delete(code);
      }
    }
    if (this.usedThisMonth(now) >= VIDEO_STOP_LIMIT && this.calls.size) {
      for (const code of [...this.calls.keys()]) {
        await this.api.deleteRoom(callRoomName(code)).catch(() => undefined);
        this.calls.delete(code);
      }
      console.warn('🎥 Free video minutes nearly used up: closed the running calls.');
    }
  }
}
