import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { OfflineBanner, PHASE_LABEL, PrefsMenu, RoomPill, Shell } from '../components/ui';
import { clearSession, loadSession } from '../lib/session';
import { VideoDock } from '../components/VideoDock';
import { PhaseCurtain, usePhaseFx } from '../components/PhaseCurtain';
import { useRoom } from '../lib/useRoom';
import { HostDashboard } from './HostDashboard';
import { PlayerGame } from './PlayerGame';

export default function Room() {
  const { code = '' } = useParams();
  const upper = code.toUpperCase();
  const session = loadSession(upper);
  const auth = session ? { token: session.token } : null;
  const { view, status, endedReason, send, serverNow } = useRoom(upper, auth);
  const scene = usePhaseFx(view);
  useEffect(() => {
    document.title = view?.game ? `${PHASE_LABEL[view.game.phase]} · Mafia Night` : 'Lobby · Mafia Night';
  }, [view?.game?.phase]);

  if (!session) return <Navigate to={`/join/${upper}`} replace />;

  if (status === 'denied' || status === 'ended') {
    return (
      <Shell>
        <div className="card mx-auto max-w-md p-6 text-center">
          <h1 className="font-[family-name:var(--font-display)] text-2xl text-gold">{status === 'ended' ? 'Session ended' : 'Can’t open this room'}</h1>
          <p className="mt-3 text-mute">{endedReason}</p>
          <div className="mt-5 flex flex-col gap-2">
            <Link
              className="btn btn-primary"
              to={`/join/${upper}`}
              onClick={() => clearSession(upper)}
            >
              Join again
            </Link>
            <Link className="btn btn-ghost" to="/" onClick={() => clearSession(upper)}>
              Home
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  const isHost = view?.kind === 'host';
  return (
    <Shell
      wide={isHost}
      right={
        <>
          <RoomPill code={upper} status={status} />
          <PrefsMenu />
        </>
      }
    >
      <OfflineBanner status={status} />
      <PhaseCurtain scene={scene} />
      {view && view.settings.playMode === 'online' && view.settings.videoCall && <VideoDock view={view} code={upper} token={session.token} />}
      {!view ? (
        <div className="grid min-h-[50vh] place-items-center text-mute" role="status">
          <div className="text-center">
            <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-gold border-t-transparent" />
            Connecting to room {upper}…
          </div>
        </div>
      ) : isHost ? (
        <HostDashboard view={view} send={send} serverNow={serverNow} />
      ) : view.me ? (
        <PlayerGame view={view} send={send} serverNow={serverNow} />
      ) : (
        <p className="text-mute">You are not seated in this room.</p>
      )}
    </Shell>
  );
}
