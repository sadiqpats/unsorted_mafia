import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { join } from 'node:path';
import { Server as IOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import { GameError } from '../shared/engine';
import { MAX_PLAYERS, MIN_PLAYERS } from '../shared/settings';
import { RoomService, type Identity } from './rooms';
import { RateLimiter, hashToken, safeEqualHex, secureRng } from './security';
import { VideoError, VideoService, type VideoConfig } from './video';
import { mountCharades } from './charades/http';
import { Store } from './store';
import { buildPublic, buildView } from './views';

export interface AppOptions {
  dbPath: string;
  staticDir?: string;
  corsOrigin?: string | string[];
  trustProxy?: boolean;
  tickMs?: number;
  roomTtlHours?: number;
  httpBurst?: number;
  /**
   * Code required to HOST a game. string = required; null = hosting disabled (production
   * with HOST_CODE missing); undefined = no code needed (local dev / tests).
   */
  hostCode?: string | null;
  httpPerSec?: number;
  /** LiveKit keys for video calls in online games (null/undefined = video off). */
  video?: VideoConfig | null;
}

interface SocketData {
  code: string;
  identity: Identity;
  tokenHash: string;
  presenceId: string | null;
}

const NameSchema = z.string().min(1).max(40);
const CreateSchema = z.object({
  hostName: NameSchema,
  hostCode: z.string().max(64).optional(),
  hostPlays: z.boolean().optional(),
  playerCount: z.number().int().min(MIN_PLAYERS).max(MAX_PLAYERS).optional(),
});
const JoinSchema = z.object({ name: NameSchema });
const RejoinSchema = z.object({ rejoinCode: z.string().min(3).max(12) });
const CodeSchema = z.string().regex(/^[A-Za-z0-9]{3,8}$/);
const PhotoSchema = z.object({ photo: z.string().max(220_000).nullable() });

export function createApp(opts: AppOptions) {
  const store = new Store(opts.dbPath);
  const video = opts.video ? new VideoService(opts.video, store) : null;
  const app = express();
  const http: HttpServer = createServer(app);
  const io = new IOServer(http, {
    cors: opts.corsOrigin ? { origin: opts.corsOrigin } : undefined,
    maxHttpBufferSize: 32_000,
    // Phones throttle or pause pages when the screen locks or the player switches apps.
    // Be patient before declaring a phone gone (25s between pings, 45s grace).
    pingInterval: 25_000,
    pingTimeout: 45_000,
  });

  // -------------------------------------------------------------- realtime fan-out
  // Many changes at once (a burst of reconnects, everyone voting) send ONE update per room, not one each.
  // The first change goes out at once; more changes within 150 ms are folded into one follow-up update.
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const lastSent = new Map<string, number>();
  const broadcast = (code: string) => {
    if (pending.has(code)) return;
    const wait = (lastSent.get(code) ?? 0) + 150 - Date.now();
    if (wait <= 0) {
      lastSent.set(code, Date.now());
      return broadcastNow(code);
    }
    pending.set(
      code,
      setTimeout(() => {
        pending.delete(code);
        lastSent.set(code, Date.now());
        broadcastNow(code);
      }, wait),
    );
  };
  const broadcastNow = (code: string) => {
    const room = service.get(code);
    if (!room) return;
    if (video?.hasCall(code)) void video.sync(room).catch((e) => console.error('video sync failed:', e instanceof Error ? e.message : e));
    const connected = service.connected(code);
    const now = Date.now();
    const shared = buildPublic(room, connected, now);
    for (const sid of io.sockets.adapter.rooms.get(`room:${code}`) ?? []) {
      const s = io.sockets.sockets.get(sid);
      if (!s) continue;
      const data = s.data as SocketData;
      s.emit('state', buildView(room, data.identity.viewer, connected, now, shared));
    }
  };

  const endSessions = (code: string, who: string, reason: string) => {
    for (const sid of io.sockets.adapter.rooms.get(`room:${code}`) ?? []) {
      const s = io.sockets.sockets.get(sid);
      if (!s) continue;
      const d = s.data as SocketData;
      const isPlayer = d.identity.viewer.kind === 'player';
      const match = who === 'all' || (isPlayer && d.identity.playerId === who);
      if (!match) continue;
      // A rejoin moves a seat: keep the new device's socket (matching token) connected.
      if (who !== 'all' && service.stillValid(code, d.identity, d.tokenHash)) continue;
      s.emit('session_ended', { reason });
      s.disconnect(true);
    }
  };

  const service = new RoomService({
    store,
    rng: secureRng,
    roomTtlMs: (opts.roomTtlHours ?? 12) * 3600_000,
    onChange: (code) => broadcast(code),
    onSessionEnded: (code, who, reason) => setImmediate(() => endSessions(code, who, reason)),
  });

  // -------------------------------------------------------------- HTTP
  if (opts.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // CORS — only needed when the website is hosted elsewhere (e.g. Vercel) and CLIENT_ORIGIN lists it.
  const allowed = new Set([opts.corsOrigin ?? []].flat());
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
      res.setHeader('Access-Control-Max-Age', '600');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), autoplay=(self), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss: https://*.livekit.cloud wss://*.livekit.cloud; worker-src 'self' blob:; frame-ancestors 'none'",
    );
    next();
  });
  // Photo upload needs a bigger body than every other route, so it is registered before the 8 KB parser.
  app.post('/api/rooms/:code/photo', express.json({ limit: '250kb' }), (req, res, next) => limit(req, res, next), (req, res) => {
    const code = CodeSchema.safeParse(req.params.code);
    const body = PhotoSchema.safeParse(req.body);
    if (!code.success || !body.success) return res.status(400).json({ error: { code: 'bad_request', message: 'Invalid photo upload.' } });
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    try {
      res.json(service.setPhoto(code.data, token, body.data.photo));
    } catch (e) {
      if (e instanceof GameError && e.code === 'forbidden') return res.status(401).json({ error: { code: e.code, message: e.message } });
      sendError(res, e);
    }
  });
  app.use(express.json({ limit: '8kb' }));

  // Generous per-IP limit: at a venue, every guest's phone can share one public IP (NAT).
  const httpLimiter = new RateLimiter(opts.httpBurst ?? 300, opts.httpPerSec ?? 5);
  const limit = (req: Request, res: Response, next: NextFunction) => {
    if (!httpLimiter.take(req.ip ?? 'unknown')) return res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests — slow down a little.' } });
    next();
  };
  const sendError = (res: Response, e: unknown) => {
    if (e instanceof GameError) {
      const status = e.code === 'no_room' ? 404 : ['room_full', 'in_progress', 'name_taken', 'room_closed'].includes(e.code) ? 409 : 400;
      return res.status(status).json({ error: { code: e.code, message: e.message } });
    }
    console.error(e);
    return res.status(500).json({ error: { code: 'server_error', message: 'Something went wrong.' } });
  };

  const startedAt = new Date().toISOString();
  app.get('/api/health', (_req, res) =>
    res.json({
      ok: true,
      rooms: service.rooms.size,
      // Rooms with a game in progress right now (handy before a deploy: a restart ends them).
      liveGames: [...service.rooms.values()].filter((r) => r.status === 'active').length + [...charades.rooms.values()].filter((r) => r.status === 'playing').length,
      charadesRooms: charades.rooms.size,
      startedAt,
    }),
  );
  // Lets the Host page know whether to show the host-code box.
  app.get('/api/config', (_req, res) => res.json({ hostCodeRequired: opts.hostCode !== undefined }));

  // A pass into this room's video call (online games with the video call switched on).
  app.post('/api/rooms/:code/video', limit, async (req, res) => {
    const code = CodeSchema.safeParse(req.params.code);
    if (!code.success) return res.status(400).json({ error: { code: 'bad_request', message: 'Bad request.' } });
    if (!video) return res.status(503).json({ error: { code: 'video_off', message: 'Video calls are not set up on this server yet.' } });
    const seat = service.videoSeat(code.data.toUpperCase(), (req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
    if (!seat) return res.status(401).json({ error: { code: 'forbidden', message: 'Join the room first.' } });
    if (!seat.on) return res.status(409).json({ error: { code: 'video_disabled', message: 'The host has not switched on the video call for this game.' } });
    try {
      res.json(await video.pass(seat.room, seat.userId, seat.name, Date.now()));
    } catch (e) {
      if (e instanceof VideoError && e.code === 'video_limit') return res.status(429).json({ error: { code: e.code, message: e.message } });
      console.error('video pass failed:', e instanceof Error ? e.message : e);
      res.status(502).json({ error: { code: 'video_failed', message: 'The video call could not start. Try again in a moment.' } });
    }
  });


  // Only people with the host code can open rooms. 5 wrong codes lock that address out for 10 minutes.
  const hostCodeFails = new Map<string, { count: number; until: number }>();
  const checkHostCode = (ip: string, given: string | undefined): { status: number; code: string; message: string } | null => {
    if (opts.hostCode === undefined) return null;
    if (opts.hostCode === null) return { status: 503, code: 'hosting_disabled', message: 'Hosting is not set up on this server yet (HOST_CODE is missing).' };
    const now = Date.now();
    const rec = hostCodeFails.get(ip);
    if (rec && rec.until > now) return { status: 429, code: 'locked', message: 'Too many wrong host codes. Try again in a few minutes.' };
    if (safeEqualHex(hashToken(given ?? ''), hashToken(opts.hostCode))) {
      hostCodeFails.delete(ip);
      return null;
    }
    const count = (rec && rec.until <= now && rec.until !== 0 ? 0 : (rec?.count ?? 0)) + 1;
    hostCodeFails.set(ip, count >= 5 ? { count: 0, until: now + 10 * 60_000 } : { count, until: 0 });
    if (hostCodeFails.size > 5000) hostCodeFails.clear();
    return { status: 403, code: 'bad_host_code', message: 'That host code is not correct.' };
  };

  // Pass-and-play games (one phone, no room) only need to know the host code is right.
  app.post('/api/host-check', limit, (req, res) => {
    const given = typeof req.body?.hostCode === 'string' ? req.body.hostCode.trim() : '';
    const denied = checkHostCode(req.ip ?? 'unknown', given);
    if (denied) return res.status(denied.status).json({ error: { code: denied.code, message: denied.message } });
    res.json({ ok: true });
  });

  // The lights helper (a small program on a computer at home, on the same Wi-Fi as the lights)
  // asks which rooms want the home lights. Host code required, like opening a room.
  app.get('/api/lights/rooms', limit, (req, res) => {
    const given = req.get('x-host-code') ?? undefined;
    const denied = checkHostCode(req.ip ?? 'unknown', given);
    if (denied) return res.status(denied.status).json({ error: { code: denied.code, message: denied.message } });
    const rooms = [...service.rooms.values()]
      .filter((r) => r.status !== 'closed' && (r.game?.settings ?? r.settings).homeLights)
      .sort((a, b) => b.updatedAt - a.updatedAt) // the most recently active game first
      .map((r) => ({ code: r.code, status: r.status, updatedAt: r.updatedAt }));
    res.json({ rooms });
  });

  app.post('/api/rooms', limit, (req, res) => {
    const body = CreateSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: { code: 'bad_request', message: 'Enter a display name (1–20 characters).' } });
    const denied = checkHostCode(req.ip ?? 'unknown', body.data.hostCode);
    if (denied) return res.status(denied.status).json({ error: { code: denied.code, message: denied.message } });
    try {
      res.status(201).json(service.createRoom({ hostName: body.data.hostName, hostPlays: body.data.hostPlays, playerCount: body.data.playerCount }));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/rooms/:code', limit, (req, res) => {
    const code = CodeSchema.safeParse(req.params.code);
    const info = code.success ? service.publicInfo(code.data) : null;
    if (!info) return res.status(404).json({ error: { code: 'no_room', message: 'No room with that code. Check the code and try again.' } });
    res.json(info);
  });

  app.post('/api/rooms/:code/join', limit, (req, res) => {
    const code = CodeSchema.safeParse(req.params.code);
    const body = JoinSchema.safeParse(req.body);
    if (!code.success || !body.success) return res.status(400).json({ error: { code: 'bad_request', message: 'Enter a display name (1–20 characters).' } });
    try {
      res.status(201).json(service.join(code.data, body.data.name));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/rooms/:code/rejoin', limit, (req, res) => {
    const code = CodeSchema.safeParse(req.params.code);
    const body = RejoinSchema.safeParse(req.body);
    if (!code.success || !body.success) return res.status(400).json({ error: { code: 'bad_request', message: 'Enter the rejoin code from the host.' } });
    try {
      res.json(service.rejoin(code.data, body.data.rejoinCode));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/rooms/:code/photos/:playerId', (req, res) => {
    const photo = service.getPhoto(String(req.params.code), String(req.params.playerId));
    if (!photo) return res.status(404).end();
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.send(Buffer.from(photo.data));
  });

  // Bollywood Dumb Charades lives alongside Mafia Night on the same server.
  const socketLimiter = new RateLimiter(25, 4);
  const charades = mountCharades({
    app,
    io,
    store,
    rng: secureRng,
    limit,
    checkHostCode,
    roomTtlMs: (opts.roomTtlHours ?? 12) * 3600_000,
    allowSocket: (id) => socketLimiter.take(`c:${id}`),
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Not found' } }));

  if (opts.staticDir && existsSync(opts.staticDir)) {
    app.use(express.static(opts.staticDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(join(opts.staticDir!, 'index.html')));
  }

  // -------------------------------------------------------------- sockets

  io.use((socket, next) => {
    const auth = socket.handshake.auth as { code?: unknown; token?: unknown; display?: unknown };
    const code = typeof auth.code === 'string' ? auth.code.toUpperCase() : '';
    const room = service.get(code);
    if (!room || room.status === 'closed') return next(new Error('no_room'));
    if (auth.display === true) {
      socket.data = { code, identity: { viewer: { kind: 'public' }, playerId: null, isHost: false, sessionVersion: 0 }, tokenHash: '', presenceId: null } satisfies SocketData;
      return next();
    }
    const token = typeof auth.token === 'string' ? auth.token : undefined;
    const identity = service.authenticate(code, token);
    if (!identity) return next(new Error('unauthorized'));
    socket.data = { code, identity, tokenHash: hashToken(token!), presenceId: identity.isHost ? (room.hostPlayerId ?? 'host') : identity.playerId } satisfies SocketData;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    socket.join(`room:${data.code}`);
    if (data.presenceId) service.markPresence(data.code, data.presenceId, 1);
    // The phone that just connected gets its screen at once; everyone else gets the batched update.
    const room0 = service.get(data.code);
    if (room0) socket.emit('state', buildView(room0, data.identity.viewer, service.connected(data.code), Date.now()));
    broadcast(data.code);

    socket.on('cmd', (raw: unknown, ack?: (a: unknown) => void) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!socketLimiter.take(socket.id)) return reply({ ok: false, error: { code: 'rate_limited', message: 'Slow down a little.' } });
      if (data.identity.viewer.kind === 'public') return reply({ ok: false, error: { code: 'forbidden', message: 'Display screens are read-only.' } });
      if (!service.stillValid(data.code, data.identity, data.tokenHash)) {
        reply({ ok: false, error: { code: 'session_ended', message: 'Your session is no longer valid.' } });
        socket.emit('session_ended', { reason: 'Your session is no longer valid.' });
        return socket.disconnect(true);
      }
      reply(service.handle(data.code, data.identity, raw));
    });

    // Liveness probe from phones returning from the background: answer instantly, nothing else.
    socket.on('alive', (ack?: (ok: boolean) => void) => typeof ack === 'function' && ack(true));

    socket.on('sync', () => {
      const room = service.get(data.code);
      if (room) socket.emit('state', buildView(room, data.identity.viewer, service.connected(data.code), Date.now()));
    });

    socket.on('disconnect', () => {
      if (data.presenceId) service.markPresence(data.code, data.presenceId, -1);
      broadcast(data.code);
    });
  });

  const tickTimer = setInterval(() => {
    service.tickAll();
    charades.tickAll();
  }, opts.tickMs ?? 250);
  const sweepTimer = setInterval(() => {
    service.sweep();
    charades.sweep();
  }, 10 * 60_000);
  // Video: count minutes and re-apply permissions once a minute.
  const videoTimer = video ? setInterval(() => void video.minute((c) => service.get(c), Date.now()).catch((e) => console.error('video minute failed:', e instanceof Error ? e.message : e)), 60_000) : null;
  videoTimer?.unref?.();

  return {
    app,
    http,
    io,
    service,
    charades,
    store,
    /** Tests: run the once-a-minute video check now. */
    videoMinute: video ? (now: number) => video.minute((c) => service.get(c), now) : undefined,
    listen(port: number, host = '0.0.0.0') {
      return new Promise<number>((resolve) => {
        http.listen(port, host, () => {
          const addr = http.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    async close() {
      clearInterval(tickTimer);
      for (const t of pending.values()) clearTimeout(t);
      clearInterval(sweepTimer);
      if (videoTimer) clearInterval(videoTimer);
      await new Promise<void>((r) => io.close(() => r()));
      store.close();
    },
  };
}
