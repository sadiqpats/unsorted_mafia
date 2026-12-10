import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Participant, Room as LkRoom } from 'livekit-client';
import { Mic, MicOff, Video, VideoOff, ChevronDown, ChevronUp } from 'lucide-react';
import type { ClientView } from '../../shared/view-types';
import { tileLook, videoRules } from '../../shared/video-rules';
import { getVideoPass } from '../lib/video';

type Status = 'idle' | 'joining' | 'on' | 'error';
type Lk = typeof import('livekit-client');

/**
 * Online games with the video call switched on: everyone's camera next to the game.
 * Laptop / iPad landscape: a panel on the right. Phone / portrait: a strip at the top.
 * The server tells LiveKit who may send (see server/video.ts); this panel follows the same rules
 * (shared/video-rules.ts) so the buttons match, and lets you switch your own camera and mic off.
 */
export function VideoDock({ view, code, token }: { view: ClientView; code: string; token: string }) {
  const room = useRef<LkRoom | null>(null);
  const lk = useRef<Lk | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [small, setSmall] = useState(false);
  const [wantMic, setWantMic] = useState(true);
  const [wantCam, setWantCam] = useState(true);
  const [, bump] = useReducer((n: number) => n + 1, 0);

  const phase = view.game?.phase ?? null;
  const me = view.me;
  const rules = videoRules({ phase, alive: me?.alive ?? true, silenced: !!me?.silenced, inGame: !!view.game && !!me });

  useEffect(() => {
    document.body.classList.add('has-video');
    return () => {
      document.body.classList.remove('has-video');
      void room.current?.disconnect();
      room.current = null;
    };
  }, []);

  // Follow the game: off at Dawn and Night, the eliminated and the silenced muted. (The server enforces it too.)
  const mic = rules.micAllowed && wantMic;
  const cam = rules.camAllowed && wantCam;
  useEffect(() => {
    if (room.current && status === 'on') void applyLocal(room.current, cam, mic);
  }, [mic, cam, status]);

  const join = async () => {
    setStatus('joining');
    setError('');
    try {
      const pass = await getVideoPass(code, token);
      const L = (lk.current ??= await import('livekit-client'));
      await room.current?.disconnect();
      const r = new L.Room({ adaptiveStream: true, dynacast: true });
      room.current = r;
      for (const ev of [
        L.RoomEvent.ParticipantConnected,
        L.RoomEvent.ParticipantDisconnected,
        L.RoomEvent.TrackSubscribed,
        L.RoomEvent.TrackUnsubscribed,
        L.RoomEvent.TrackMuted,
        L.RoomEvent.TrackUnmuted,
        L.RoomEvent.LocalTrackPublished,
        L.RoomEvent.LocalTrackUnpublished,
        L.RoomEvent.ParticipantPermissionsChanged,
      ])
        r.on(ev, bump);
      // Permissions came back (Day): switch on again what you want on.
      r.on(L.RoomEvent.ParticipantPermissionsChanged, () => void applyLocal(r, camRef.current, micRef.current));
      r.on(L.RoomEvent.Disconnected, () => {
        setStatus('idle');
        bump();
      });
      await r.connect(pass.url, pass.token);
      await r.startAudio().catch(() => undefined);
      setStatus('on');
      bump();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(/permission|NotAllowed/i.test(msg) ? 'Your camera or mic is blocked. Allow them in the browser’s address bar, then try again.' : msg || 'The video call could not start.');
      setStatus('error');
    }
  };
  const micRef = useRef(mic);
  micRef.current = mic;
  const camRef = useRef(cam);
  camRef.current = cam;

  const byId = useMemo(() => new Map(view.players.map((p) => [p.id, p])), [view.players]);
  const r = room.current;
  const people: Participant[] = r && status === 'on' ? [r.localParticipant, ...r.remoteParticipants.values()] : [];
  people.sort((a, b) => Number(b === r?.localParticipant) - Number(a === r?.localParticipant) || (byId.get(a.identity)?.seat ?? 99) - (byId.get(b.identity)?.seat ?? 99));

  return (
    <aside className={`video-dock ${small ? 'is-small' : ''}`} aria-label="Video call" data-testid="video-dock">
      <div className="video-bar">
        <span className="video-title">Video call</span>
        {rules.note && status === 'on' && <span className="video-note" data-testid="video-note">{rules.note}</span>}
        {status === 'on' && (
          <>
            <button className="video-icon" onClick={() => setWantMic((v) => !v)} disabled={!rules.micAllowed} aria-label={mic ? 'Turn your mic off' : 'Turn your mic on'}>
              {mic ? <Mic size={16} /> : <MicOff size={16} />}
            </button>
            <button className="video-icon" onClick={() => setWantCam((v) => !v)} disabled={!rules.camAllowed} aria-label={cam ? 'Turn your camera off' : 'Turn your camera on'}>
              {cam ? <Video size={16} /> : <VideoOff size={16} />}
            </button>
            <button className="video-btn" onClick={() => void room.current?.disconnect()}>
              Leave
            </button>
          </>
        )}
        <button className="video-btn" onClick={() => setSmall((v) => !v)} aria-expanded={!small} aria-label={small ? 'Show the video call' : 'Hide the video call'}>
          {small ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
      </div>
      <div className="video-stage">
        {status === 'on' && lk.current ? (
          <div className="video-grid" style={{ ['--n' as string]: Math.min(4, Math.ceil(Math.sqrt(Math.max(1, people.length)))) }}>
            {people.map((p) => (
              <Tile key={p.identity} p={p} L={lk.current!} local={p === r?.localParticipant} look={tileLook(phase, byId.get(p.identity))} name={byId.get(p.identity)?.name ?? p.name ?? '?'} />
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

/**
 * Make your camera and mic match what you want and the game allows. One at a time, and checked again:
 * right after Night the server's new permissions can arrive a moment after the phase, so a first try
 * can fail.
 */
let applyRun = 0;
async function applyLocal(r: LkRoom, cam: boolean, mic: boolean) {
  const run = ++applyRun; // a newer call (the phase moved on) takes over
  const lp = r.localParticipant;
  for (let i = 0; i < 4 && run === applyRun; i++) {
    await lp.setCameraEnabled(cam).catch(() => undefined);
    await lp.setMicrophoneEnabled(mic).catch(() => undefined);
    if (run !== applyRun) return;
    if (lp.isCameraEnabled === cam && lp.isMicrophoneEnabled === mic) return;
    await new Promise((ok) => setTimeout(ok, 700));
  }
}

function Tile({ p, L, local, look, name }: { p: Participant; L: Lk; local: boolean; look: 'live' | 'out' | 'dark'; name: string }) {
  const videoEl = useRef<HTMLVideoElement>(null);
  const audioEl = useRef<HTMLAudioElement>(null);
  const camPub = p.getTrackPublication(L.Track.Source.Camera);
  const micPub = p.getTrackPublication(L.Track.Source.Microphone);
  const videoTrack = look !== 'dark' && camPub?.track && !camPub.isMuted ? camPub.track : undefined;
  const audioTrack = !local && look !== 'dark' && micPub?.track && !micPub.isMuted ? micPub.track : undefined;

  useEffect(() => {
    const el = videoEl.current;
    if (!videoTrack || !el) return;
    videoTrack.attach(el);
    return () => void videoTrack.detach(el);
  }, [videoTrack]);
  useEffect(() => {
    const el = audioEl.current;
    if (!audioTrack || !el) return;
    audioTrack.attach(el);
    return () => void audioTrack.detach(el);
  }, [audioTrack]);

  return (
    <div className={`video-tile is-${look}`} data-testid="video-tile">
      {videoTrack ? <video ref={videoEl} autoPlay playsInline muted className={local ? 'is-mirror' : ''} /> : <div className="video-blank">{name.slice(0, 1).toUpperCase()}</div>}
      {!local && <audio ref={audioEl} autoPlay />}
      <span className="video-name">
        {!audioTrack && !(local && micPub && !micPub.isMuted) && <MicOff size={12} aria-label="mic off" />} {name}
        {local ? ' (you)' : ''}
        {look === 'out' ? ' · out' : ''}
      </span>
    </div>
  );
}
