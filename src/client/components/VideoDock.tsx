import { useEffect, useMemo, useRef, useState } from 'react';
import type { DailyCall, DailyParticipant } from '@daily-co/daily-js';
import { Mic, MicOff, Video, VideoOff, ChevronDown, ChevronUp } from 'lucide-react';
import type { ClientView } from '../../shared/view-types';
import { tileLook, videoRules } from '../../shared/video-rules';
import { getVideoPass } from '../lib/video';

type Status = 'idle' | 'joining' | 'on' | 'error';

/**
 * Online games with the video call switched on: everyone's camera next to the game.
 * Laptop / iPad landscape: a panel on the right. Phone / portrait: a strip at the top.
 * The game decides what your camera and mic may do (see shared/video-rules.ts); the buttons
 * here only let you turn them off, or back on when the game allows it.
 */
export function VideoDock({ view, code, token }: { view: ClientView; code: string; token: string }) {
  const call = useRef<DailyCall | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [small, setSmall] = useState(false);
  const [wantMic, setWantMic] = useState(true);
  const [wantCam, setWantCam] = useState(true);
  const [people, setPeople] = useState<DailyParticipant[]>([]);

  const phase = view.game?.phase ?? null;
  const me = view.me;
  const rules = videoRules({ phase, alive: me?.alive ?? true, silenced: !!me?.silenced, inGame: !!view.game && !!me });
  const rulesRef = useRef(rules);
  rulesRef.current = rules;

  useEffect(() => {
    document.body.classList.add('has-video');
    return () => {
      document.body.classList.remove('has-video');
      void call.current?.destroy();
      call.current = null;
    };
  }, []);

  // The game's rules win: off at Dawn and Night, the eliminated and the silenced muted.
  useEffect(() => {
    const c = call.current;
    if (!c || status !== 'on') return;
    c.setLocalAudio(rules.micAllowed && wantMic);
    c.setLocalVideo(rules.camAllowed && wantCam);
  }, [rules.micAllowed, rules.camAllowed, wantMic, wantCam, status]);

  const join = async () => {
    setStatus('joining');
    setError('');
    try {
      const pass = await getVideoPass(code, token);
      const { default: Daily } = await import('@daily-co/daily-js');
      await call.current?.destroy();
      const c = Daily.createCallObject({ subscribeToTracksAutomatically: true, dailyConfig: { avoidEval: true } });
      call.current = c;
      const refresh = () => {
        const all = c.participants();
        setPeople(Object.values(all));
        // Anyone (or any old tab) turning a mic or camera on when the game says no: undone at once.
        const local = all.local;
        if (local && !rulesRef.current.micAllowed && local.tracks.audio.state !== 'off' && local.tracks.audio.state !== 'blocked') c.setLocalAudio(false);
        if (local && !rulesRef.current.camAllowed && local.tracks.video.state !== 'off' && local.tracks.video.state !== 'blocked') c.setLocalVideo(false);
      };
      for (const ev of ['joined-meeting', 'participant-joined', 'participant-updated', 'participant-left', 'track-started', 'track-stopped'] as const) c.on(ev, refresh);
      c.on('left-meeting', () => {
        setStatus('idle');
        setPeople([]);
      });
      c.on('error', (e) => {
        setError(e?.errorMsg ?? 'The video call stopped.');
        setStatus('error');
      });
      c.on('camera-error', () => setError('Your camera or mic is blocked. Allow them in the browser’s address bar, then rejoin.'));
      await c.join({ url: pass.url, token: pass.token, startAudioOff: !rulesRef.current.micAllowed, startVideoOff: !rulesRef.current.camAllowed });
      setStatus('on');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The video call could not start.');
      setStatus('error');
    }
  };

  const leave = async () => {
    await call.current?.leave();
  };

  const byId = useMemo(() => new Map(view.players.map((p) => [p.id, p])), [view.players]);
  const sorted = [...people].sort((a, b) => Number(b.local) - Number(a.local) || (byId.get(a.user_id)?.seat ?? 99) - (byId.get(b.user_id)?.seat ?? 99));

  return (
    <aside className={`video-dock ${small ? 'is-small' : ''}`} aria-label="Video call" data-testid="video-dock">
      <div className="video-bar">
        <span className="video-title">Video call</span>
        {rules.note && status === 'on' && <span className="video-note" data-testid="video-note">{rules.note}</span>}
        {status === 'on' && (
          <>
            <button className="video-icon" onClick={() => setWantMic((v) => !v)} disabled={!rules.micAllowed} aria-label={wantMic && rules.micAllowed ? 'Turn your mic off' : 'Turn your mic on'}>
              {wantMic && rules.micAllowed ? <Mic size={16} /> : <MicOff size={16} />}
            </button>
            <button className="video-icon" onClick={() => setWantCam((v) => !v)} disabled={!rules.camAllowed} aria-label={wantCam && rules.camAllowed ? 'Turn your camera off' : 'Turn your camera on'}>
              {wantCam && rules.camAllowed ? <Video size={16} /> : <VideoOff size={16} />}
            </button>
            <button className="video-btn" onClick={leave}>Leave</button>
          </>
        )}
        <button className="video-btn" onClick={() => setSmall((v) => !v)} aria-expanded={!small} aria-label={small ? 'Show the video call' : 'Hide the video call'}>
          {small ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
      </div>
      <div className="video-stage">
        {status === 'on' ? (
          <div className="video-grid" style={{ ['--n' as string]: Math.min(4, Math.ceil(Math.sqrt(Math.max(1, sorted.length)))) }}>
            {sorted.map((p) => (
              <Tile key={p.session_id} p={p} look={tileLook(phase, byId.get(p.user_id))} name={byId.get(p.user_id)?.name ?? p.user_name} />
            ))}
          </div>
        ) : (
          <div className="video-join">
            {status === 'joining' ? (
              <p className="text-sm text-mute">Joining the call…</p>
            ) : (
              <>
                <p className="text-sm text-bone/90">See and hear everyone while you play. Your browser will ask for your camera and mic.</p>
                <button className="btn btn-gold mt-3" onClick={join} data-testid="join-video">
                  Join the video call
                </button>
                {error && (
                  <p className="mt-2 text-xs text-ember" role="alert">
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function Tile({ p, look, name }: { p: DailyParticipant; look: 'live' | 'out' | 'dark'; name: string }) {
  const videoEl = useRef<HTMLVideoElement>(null);
  const audioEl = useRef<HTMLAudioElement>(null);
  const v = p.tracks.video;
  const a = p.tracks.audio;
  const videoTrack = look !== 'dark' && v.state === 'playable' ? v.persistentTrack : undefined;
  const audioTrack = !p.local && look !== 'dark' && a.state === 'playable' ? a.persistentTrack : undefined;

  useEffect(() => {
    if (videoEl.current) videoEl.current.srcObject = videoTrack ? new MediaStream([videoTrack]) : null;
  }, [videoTrack]);
  useEffect(() => {
    const el = audioEl.current;
    if (!el) return;
    el.srcObject = audioTrack ? new MediaStream([audioTrack]) : null;
    if (audioTrack) void el.play().catch(() => undefined);
  }, [audioTrack]);

  return (
    <div className={`video-tile is-${look}`} data-testid="video-tile">
      {videoTrack ? <video ref={videoEl} autoPlay playsInline muted className={p.local ? 'is-mirror' : ''} /> : <div className="video-blank">{name.slice(0, 1).toUpperCase()}</div>}
      {!p.local && <audio ref={audioEl} autoPlay />}
      <span className="video-name">
        {a.state !== 'playable' && <MicOff size={12} aria-label="mic off" />} {name}
        {p.local ? ' (you)' : ''}
        {look === 'out' ? ' · out' : ''}
      </span>
    </div>
  );
}
