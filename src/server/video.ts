/**
 * Video calls for online games, through Daily (daily.co).
 * Only the owner has a Daily account. Players never sign up: for each game room the server makes a
 * private Daily call and hands each seated player a short-lived pass (a meeting token) for it.
 * Set on the server (Render → Environment), never in the repo:
 *   DAILY_API_KEY   from the Daily dashboard → Developers.
 *
 * Free plan guard: Daily gives 10,000 participant-minutes a month free and then bills. Before each pass
 * the server adds up this month's minutes at Daily; past VIDEO_START_LIMIT no new call starts, and past
 * VIDEO_STOP_LIMIT the running calls are closed. The count assumes everyone stayed for the whole call,
 * so it can only overestimate.
 */
export interface VideoConfig {
  apiKey: string;
  /** Tests swap the network call out. */
  fetch?: typeof fetch;
}

export const VIDEO_FREE_MINUTES = 10_000;
/** The most people in one call on Daily's free plan (21+ is refused). */
export const FREE_PLAN_MAX_PEOPLE = 20;
/** No new calls once this many minutes are used this month (room for a game already running). */
export const VIDEO_START_LIMIT = 7_500;
/** Running calls are closed here, before the free minutes run out. */
export const VIDEO_STOP_LIMIT = 9_700;

export function videoConfigFromEnv(env: NodeJS.ProcessEnv): VideoConfig | null {
  const apiKey = env.DAILY_API_KEY?.trim();
  return apiKey ? { apiKey } : null;
}

const API = 'https://api.daily.co/v1';

/** The call's name at Daily: one call per game room. */
export const callRoomName = (code: string) => `unsorted-mafia-${code.toLowerCase()}`;

const roomUrls = new Map<string, { url: string; exp: number }>();

export class VideoError extends Error {
  constructor(
    public code: 'video_limit' | 'video_failed',
    message: string,
  ) {
    super(message);
  }
}

async function daily(cfg: VideoConfig, path: string, init: { method: string; body?: unknown }) {
  const res = await (cfg.fetch ?? fetch)(`${API}${path}`, {
    method: init.method,
    headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, json };
}

interface Meeting {
  id: string;
  duration?: number;
  ongoing?: boolean;
  max_participants?: number;
  start_time?: number;
  participants?: { duration?: number }[];
}

let usageCache: { at: number; month: number; minutes: number } | null = null;

/** Participant-minutes used at Daily since the 1st of this month (UTC), cached for 2 minutes. */
export async function monthUsage(cfg: VideoConfig, now: number, fresh = false): Promise<number> {
  const d = new Date(now);
  const monthStart = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  if (!fresh && usageCache && usageCache.month === monthStart && now - usageCache.at < 120_000) return usageCache.minutes;
  let seconds = 0;
  let after: string | undefined;
  for (let page = 0; page < 30; page++) {
    const q = `/meetings?timeframe_start=${monthStart}&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`;
    const r = await daily(cfg, q, { method: 'GET' });
    if (!r.ok) throw new VideoError('video_failed', `Daily usage: ${r.status}`);
    const list = (Array.isArray(r.json.data) ? r.json.data : []) as Meeting[];
    for (const m of list) {
      // A call still running counts up to now.
      const length = m.ongoing && m.start_time ? Math.max(m.duration ?? 0, now / 1000 - m.start_time) : (m.duration ?? 0);
      const perPerson = m.participants?.reduce((sum, p) => sum + (p.duration ?? 0), 0) ?? 0;
      // Whichever is bigger: the sum of each person's time, or the whole call times its peak head-count.
      seconds += Math.max(perPerson, length * (m.max_participants ?? 1));
    }
    if (list.length < 100) break;
    after = list[list.length - 1].id;
  }
  const minutes = Math.ceil(seconds / 60);
  usageCache = { at: now, month: monthStart, minutes };
  return minutes;
}

/** Makes (or finds) the private call for this game room. It closes itself after 12 hours. */
async function ensureRoom(cfg: VideoConfig, code: string, now: number): Promise<string> {
  const name = callRoomName(code);
  const cached = roomUrls.get(name);
  if (cached && cached.exp > now / 1000 + 3600) return cached.url;
  const exp = Math.floor(now / 1000) + 12 * 3600;
  let r = await daily(cfg, '/rooms', {
    method: 'POST',
    body: {
      name,
      privacy: 'private',
      properties: { exp, eject_at_room_exp: true, max_participants: FREE_PLAN_MAX_PEOPLE, enable_prejoin_ui: false, enable_knocking: false, enable_screenshare: false, enable_chat: false, enable_people_ui: false },
    },
  });
  if (!r.ok) r = await daily(cfg, `/rooms/${name}`, { method: 'GET' }); // already made earlier tonight
  if (!r.ok || typeof r.json.url !== 'string') throw new VideoError('video_failed', `Daily room: ${r.status} ${String(r.json.info ?? r.json.error ?? '')}`.trim());
  const roomExp = Number((r.json.config as { exp?: number } | undefined)?.exp ?? exp);
  roomUrls.set(name, { url: r.json.url, exp: roomExp });
  return r.json.url;
}

/** A pass for one player into one room's call, valid for 6 hours. userId = the player's id in the game. */
export async function videoPass(cfg: VideoConfig, input: { code: string; userId: string; name: string; moderator: boolean; now: number }) {
  if ((await monthUsage(cfg, input.now)) >= VIDEO_START_LIMIT) {
    throw new VideoError('video_limit', 'This month’s free video minutes are used up. Play on without video — it comes back on the 1st.');
  }
  const url = await ensureRoom(cfg, input.code, input.now);
  const r = await daily(cfg, '/meeting-tokens', {
    method: 'POST',
    body: {
      properties: {
        room_name: callRoomName(input.code),
        user_name: input.name,
        user_id: input.userId,
        is_owner: input.moderator,
        exp: Math.floor(input.now / 1000) + 6 * 3600,
        enable_prejoin_ui: false,
        start_video_off: false,
      },
    },
  });
  if (!r.ok || typeof r.json.token !== 'string') throw new VideoError('video_failed', `Daily token: ${r.status}`);
  return { url, token: r.json.token };
}

/**
 * Run every few minutes while calls exist: past the stop limit, every call this server made is deleted at
 * Daily (which ends it for everyone). Returns how many were closed.
 */
export async function enforceVideoLimit(cfg: VideoConfig, now: number): Promise<number> {
  if (!roomUrls.size) return 0;
  if ((await monthUsage(cfg, now, true)) < VIDEO_STOP_LIMIT) return 0;
  let closed = 0;
  for (const name of [...roomUrls.keys()]) {
    const r = await daily(cfg, `/rooms/${name}`, { method: 'DELETE' });
    if (r.ok || r.status === 404) {
      roomUrls.delete(name);
      closed++;
    }
  }
  if (closed) console.warn(`🎥 Free video minutes nearly used up: closed ${closed} call(s).`);
  return closed;
}

/** Tests only. */
export function resetVideoState() {
  roomUrls.clear();
  usageCache = null;
}
