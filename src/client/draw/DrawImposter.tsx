import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandMark, PrefsMenu, Toggle, useConfirm, useTitle } from '../components/ui';
import { useFx } from '../lib/prefs';
import { api, ApiError } from '../lib/api';
import { DrawMark } from './art';
import { autoPick, freshAuto, imposterCount, pickFits, pickLabel, PICKS, type Auto, type Pick } from './imposters';
import { accused, caught, isTwist, roundPoints } from './score';
import { BOLLYWOOD, OBJECTS, type Card } from './words';

/**
 * Draw the Imposter — a pass-and-play icebreaker on ONE phone. Each round everyone gets the same
 * thing to draw on paper, except the imposter(s), who only see "You are the IMPOSTER" (and,
 * if the host allows it, a vague hint). Draw, show, vote on the phone, then reveal. A caught imposter
 * gets one last guess at the word. Endless rounds until the host stops; scores add up (score.ts) and
 * players can be added between rounds.
 *
 * How many imposters: the host either picks before every round (1–5, all but one, everyone) or
 * lets the auto pattern decide (1, 2, maybe 3–4, then a twist round) — see imposters.ts.
 */

type Deck = 'bollywood' | 'objects' | 'mix';
type Mode = 'auto' | 'choose';
type Stage = 'pass' | 'peek' | 'draw' | 'vote' | 'chance' | 'reveal' | 'next';
type Round = { n: number; word: string; hint: string; deck: Exclude<Deck, 'mix'>; imposters: number[]; seen: number; size: number; votes: number[]; steal?: boolean };
type Game = {
  v: 3;
  players: string[];
  deck: Deck;
  hostPlays: boolean;
  mode: Mode;
  pick: Pick; // "choose" mode: next round's imposters
  auto: Auto; // "auto" mode: where the pattern is
  hints: boolean;
  round: Round | null;
  used: string[];
  /** Points so far, by player index. */
  scores: number[];
  stage: Stage;
};

const KEY = 'draw-imposter:game';
const load = (): Game | null => {
  try {
    const g = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (g?.v !== 3) return null; // a game saved by the older version just starts fresh
    // Never reopen on someone's secret word: a reload must not show it to whoever is holding the phone.
    return g.stage === 'peek' ? { ...g, stage: 'pass' } : g;
  } catch {
    return null;
  }
};
const save = (g: Game | null) => {
  try {
    if (g) sessionStorage.setItem(KEY, JSON.stringify(g));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the game just won't survive a reload */
  }
};

const rand = (n: number) => Math.floor(Math.random() * n);
function shuffle<T>(a: T[]): T[] {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function newRound(g: Game): Game {
  const n = (g.round?.n ?? 0) + 1;
  const deck = g.deck === 'mix' ? (Math.random() < 0.5 ? 'bollywood' : 'objects') : g.deck;
  const list: Card[] = deck === 'bollywood' ? BOLLYWOOD : OBJECTS;
  let pool = list.filter((c) => !g.used.includes(c.w));
  if (!pool.length) pool = list;
  const card = pool[rand(pool.length)];
  let pick = g.pick;
  let auto = g.auto;
  if (g.mode === 'auto') ({ pick, next: auto } = autoPick(g.auto));
  const count = imposterCount(pick, g.players.length);
  const imposters = shuffle([...g.players.keys()])
    .slice(0, count)
    .sort((a, b) => a - b);
  return { ...g, auto, round: { n, word: card.w, hint: card.hint, deck, imposters, seen: 0, size: g.players.length, votes: [] }, used: [...g.used, card.w].slice(-80), stage: 'pass' };
}

export default function DrawImposter() {
  useTitle('Draw the Imposter · Unsorted');
  const [game, setGame] = useState<Game | null>(load);
  const [authed, setAuthed] = useState(() => {
    try {
      return sessionStorage.getItem('draw-imposter:ok') === '1';
    } catch {
      return false;
    }
  });
  const lastNames = useRef<string[]>([]);
  if (game) lastNames.current = game.players;
  useEffect(() => save(game), [game]);

  return (
    <div className="draw-page grain vignette min-h-dvh overflow-x-hidden">
      <header className="relative z-40 mx-auto flex h-16 max-w-xl items-center justify-between px-4">
        <BrandMark label={null} to="/" />
        <PrefsMenu />
      </header>
      <main className="relative z-10 mx-auto max-w-xl px-4 pb-16">
        {!authed ? <Gate onOk={() => setAuthed(true)} /> : !game ? <Setup last={lastNames.current} onStart={(g) => setGame(newRound(g))} /> : <Play game={game} setGame={setGame} />}
      </main>
    </div>
  );
}

function Title({ sub }: { sub?: string }) {
  return (
    <div className="text-center">
      <div className="anim-fade-up mx-auto w-fit">
        <DrawMark size={92} />
      </div>
      <h1 className="brand-title mt-3 text-4xl font-black">Draw the Imposter</h1>
      {sub && <p className="mt-2 font-[family-name:var(--font-serif)] text-lg italic text-mute">{sub}</p>}
    </div>
  );
}

function Gate({ onOk }: { onOk: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/api/host-check', { hostCode: code });
      try {
        sessionStorage.setItem('draw-imposter:ok', '1');
      } catch {
        /* fine */
      }
      onOk();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-6 pt-6">
      <Title sub="One phone. Pass it round. Draw on paper. Find the imposter." />
      <form
        className="card space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) go();
        }}
      >
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Host code</span>
          <input className="field w-full" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Only the host knows it" />
        </label>
        {err && <p className="text-sm text-ember">{err}</p>}
        <button className="btn btn-primary w-full" disabled={busy || !code.trim()}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
      </form>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="card p-5">
      <h2 className="mb-3 flex items-center gap-3 text-base font-semibold">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-gold/50 font-[family-name:var(--font-display)] text-sm text-gold">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Segmented choice: big, thumb-friendly buttons. */
function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string, string?][]; label: string }) {
  return (
    <div className={`grid gap-2 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`} role="radiogroup" aria-label={label}>
      {options.map(([v, title, sub]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`seg ${value === v ? 'is-on' : ''}`}>
          <span className="font-semibold">{title}</span>
          {sub && <span className="mt-0.5 block text-xs font-normal text-mute">{sub}</span>}
        </button>
      ))}
    </div>
  );
}

/** 1 2 3 4 5 · All but 1 · Everyone. Picks that can't happen at this table are greyed out. */
function PickChips({ value, players, onChange }: { value: Pick; players: number; onChange: (p: Pick) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Number of imposters">
      {PICKS.map((p) => {
        const fits = pickFits(p, players);
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={value === p}
            disabled={!fits}
            onClick={() => onChange(p)}
            className={`pick ${typeof p === 'number' ? 'is-num' : ''} ${value === p ? 'is-on' : ''}`}
          >
            {pickLabel(p)}
          </button>
        );
      })}
    </div>
  );
}

function pickExplain(pick: Pick, players: number) {
  if (pick === 'all') return `Everyone is the imposter. Nobody has the word — and nobody knows that.`;
  if (pick === 'allButOne') return `${players - 1} imposters. Only one person has the real word!`;
  const n = imposterCount(pick, players);
  return `${n} imposter${n === 1 ? '' : 's'} this round.`;
}

function Setup({ last, onStart }: { last: string[]; onStart: (g: Game) => void }) {
  const [count, setCount] = useState(last.length || 6);
  const [names, setNames] = useState<string[]>(() => Array.from({ length: 30 }, (_, i) => last[i] ?? ''));
  const [asked, setAsked] = useState(false);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [deck, setDeck] = useState<Deck>('mix');
  const [hostPlays, setHostPlays] = useState(true);
  // A host who plays usually wants the surprise; a host who only runs the game usually picks.
  const [mode, setMode] = useState<Mode>('auto');
  const [modeTouched, setModeTouched] = useState(false);
  const [pick, setPick] = useState<Pick>(1);
  const [hints, setHints] = useState(true);
  const changeHostPlays = (v: boolean) => {
    setHostPlays(v);
    if (!modeTouched) setMode(v ? 'auto' : 'choose');
  };
  const missing = names.slice(0, count).filter((n, i) => !n.trim() && !(hostPlays && i === 0)).length;
  const start = (anyway = false) => {
    if (missing && !anyway) {
      setAsked(true);
      inputs.current[names.findIndex((n, i) => !n.trim() && !(hostPlays && i === 0))]?.focus();
      return;
    }
    const players = Array.from({ length: count }, (_, i) => names[i].trim() || (hostPlays && i === 0 ? 'Host' : `Player ${i + 1}`));
    onStart({ v: 3, scores: [], players, deck, hostPlays, mode, pick: pickFits(pick, count) ? pick : 1, auto: freshAuto(), hints, round: null, used: [], stage: 'pass' });
  };
  return (
    <div className="space-y-4 pt-2">
      <Title sub="One phone. Draw on paper. Spot the faker." />

      <Step n={1} title="Who’s playing?">
        <div className="flex items-center justify-center gap-4">
          <button className="btn btn-ghost !min-h-12 w-14 text-2xl" onClick={() => setCount((c) => Math.max(3, c - 1))} aria-label="One fewer">
            −
          </button>
          <div className="text-center">
            <span className="block w-20 font-[family-name:var(--font-display)] text-5xl text-gold" data-testid="draw-count">
              {count}
            </span>
            <span className="text-xs text-mute">players</span>
          </div>
          <button className="btn btn-ghost !min-h-12 w-14 text-2xl" onClick={() => setCount((c) => Math.min(30, c + 1))} aria-label="One more">
            +
          </button>
        </div>
        <div className="mt-3">
          <Toggle label="I’m playing too" hint={hostPlays ? 'You’re one of the players, so you won’t know who the imposter is.' : 'You just run the game and pass the phone round.'} checked={hostPlays} onChange={changeHostPlays} />
        </div>
        <p className="mb-2 mt-4 text-sm font-medium">Everyone’s names</p>
        <div className="grid grid-cols-2 gap-2">
          {Array.from({ length: count }, (_, i) => (
            <input
              key={i}
              ref={(el) => void (inputs.current[i] = el)}
              className="field"
              value={names[i]}
              maxLength={16}
              autoComplete="off"
              enterKeyHint={i < count - 1 ? 'next' : 'done'}
              aria-label={`Name of player ${i + 1}`}
              placeholder={hostPlays && i === 0 ? 'You (host)' : `Player ${i + 1}`}
              onChange={(e) => setNames((n) => n.map((x, k) => (k === i ? e.target.value : x)))}
              onKeyDown={(e) => e.key === 'Enter' && (i < count - 1 ? inputs.current[i + 1]?.focus() : e.currentTarget.blur())}
            />
          ))}
        </div>
      </Step>

      <Step n={2} title="What do you draw?">
        <Segmented
          label="Deck"
          value={deck}
          onChange={setDeck}
          options={[
            ['bollywood', '🎬 Filmy', `${BOLLYWOOD.length} films`],
            ['objects', '🤪 Quirky', `${OBJECTS.length} scenes`],
            ['mix', '🎲 Mix', 'a bit of both'],
          ]}
        />
      </Step>

      <Step n={3} title="Imposters">
        <Segmented
          label="How many imposters"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setModeTouched(true);
          }}
          options={[
            ['auto', '🎲 Surprise me', 'the game decides'],
            ['choose', '🎯 I choose', 'pick every round'],
          ]}
        />
        {mode === 'auto' ? (
          <p className="mt-3 rounded-xl border border-line/60 bg-black/20 p-3 text-sm text-mute">
            Starts with one imposter and builds up round by round — then comes a twist round where <b className="text-bone">everyone</b> (or everyone but one) is the imposter. Then it starts again.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            <PickChips value={pickFits(pick, count) ? pick : 1} players={count} onChange={setPick} />
            <p className="text-sm text-mute">{pickExplain(pickFits(pick, count) ? pick : 1, count)} You can change it before every round.</p>
            {hostPlays && <p className="text-xs text-gold">You’re playing, so you’ll know how many — but not who.</p>}
          </div>
        )}
        <div className="mt-2">
          <Toggle label="Give the imposter a secret hint" hint="A vague clue like “comedy · money trouble”, to help them bluff." checked={hints} onChange={setHints} />
        </div>
      </Step>

      <button className="btn btn-gold w-full text-lg" onClick={() => start()}>
        Start round 1
      </button>
      {asked && missing > 0 && (
        <p className="text-center text-sm text-mute" role="alert">
          {missing === 1 ? '1 player has' : `${missing} players have`} no name yet.{' '}
          <button className="text-gold underline underline-offset-4" onClick={() => start(true)}>
            Start without names
          </button>
        </p>
      )}
      <HowTo />
    </div>
  );
}

function HowTo() {
  return (
    <div className="card p-5 text-sm text-mute">
      <p className="mb-2 font-semibold text-bone">How to play</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Pass the phone round. Each player taps to see their secret word, then hides it.</li>
        <li>Everyone draws their word on paper. The imposter doesn’t know it, so they fake it!</li>
        <li>Show the drawings, talk, then pass the phone round once more: everyone votes in secret.</li>
        <li>Caught? The imposter gets one last chance to say the word and steal the win.</li>
        <li>Vote for an imposter: 1 point. Fool the table: 2 points. Sometimes there are more imposters than you think…</li>
      </ol>
    </div>
  );
}

/** A 60/90-second drawing clock, so the table doesn't wait forever for the slowest artist. */
function DrawClock() {
  const { play } = useFx();
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const start = (s: number) => {
    setEndsAt(Date.now() + s * 1000);
    setLeft(s);
  };
  // Counted from the end time, so it stays right even if the phone was busy or the screen dimmed.
  useEffect(() => {
    if (endsAt === null) return;
    const id = setInterval(() => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))), 250);
    return () => clearInterval(id);
  }, [endsAt]);
  useEffect(() => {
    if (left !== 0) return;
    setEndsAt(null);
    play('gong');
    navigator.vibrate?.([200, 100, 200]);
  }, [left]);
  if (left === null)
    return (
      <div className="flex justify-center gap-2">
        {[60, 90].map((s) => (
          <button key={s} className="btn btn-ghost !min-h-10 text-sm" onClick={() => start(s)}>
            ⏱ {s}s timer
          </button>
        ))}
      </div>
    );
  return (
    <button
      className={`draw-clock ${left <= 10 ? 'is-urgent' : ''}`}
      onClick={() => {
        setEndsAt(null);
        setLeft(null);
      }}
      aria-label="Stop the timer"
    >
      {left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Pens down! ✋'}
    </button>
  );
}

/**
 * One player's secret paper. ANTI-CHEAT: the word and the imposter get the same paper — same size, same
 * colour, same four lines — so nobody across the table can tell them apart. It covers itself after 8 seconds
 * (and when the phone comes back from another app), so a forgotten phone gives nothing away.
 */
function SecretPaper({ word, hint }: { /** null = the imposter */ word: string | null; hint: string | null }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (hidden) return;
    // Tests may change this via window.__CARD_HIDE_MS (as in Dumb Charades).
    const t = setTimeout(() => setHidden(true), (window as unknown as { __CARD_HIDE_MS?: number }).__CARD_HIDE_MS ?? 8_000);
    return () => clearTimeout(t);
  }, [hidden]);
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && setHidden(true);
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  if (hidden)
    return (
      <button className="paper paper-secret w-full px-6" data-testid="draw-cover" onClick={() => setHidden(false)}>
        <span className="text-4xl" aria-hidden="true">
          🙈
        </span>
        <span className="paper-word !text-4xl">Hidden</span>
        <span className="mt-3 text-sm text-[#6b5d4c]">Only you may tap to see it again</span>
      </button>
    );
  return (
    <div className="paper paper-secret anim-pop w-full px-6">
      <p className="paper-eyebrow">Shh…</p>
      {word === null ? (
        <p className="paper-word">You are the IMPOSTER</p>
      ) : (
        <p className="paper-word" data-testid="draw-word">
          {word}
        </p>
      )}
      <p className="mt-4 text-sm text-[#6b5d4c]">{word === null ? 'Fake it! Draw something believable.' : 'Draw this. Don’t say it out loud.'}</p>
      {word === null && hint ? (
        <p className="mt-2 text-sm text-[#2b241d]" data-testid="draw-hint">
          Hint: <b>{hint}</b>
        </p>
      ) : (
        <p className="mt-2 text-sm text-[#2b241d]">Keep a straight face.</p>
      )}
    </div>
  );
}

/** One player's secret vote. Every ballot looks the same, and it is locked before the phone moves on. */
function Ballot({ players, voter, last, onVote }: { players: string[]; voter: number; last: boolean; onVote: (target: number) => void }) {
  const [pick, setPick] = useState<number | null>(null);
  return (
    <div className="card panel-open space-y-4 p-5 text-center" data-testid="draw-vote">
      <p className="eyebrow">Secret vote · {voter + 1} of {players.length}</p>
      <p className="brand-title break-words text-4xl font-black">{players[voter]}</p>
      <p className="text-mute">Who is the imposter?</p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Who is the imposter?">
        {players.map((p, i) =>
          i === voter ? null : (
            <button key={i} type="button" role="radio" aria-checked={pick === i} onClick={() => setPick(i)} className={`seg min-h-12 break-words font-semibold ${pick === i ? 'is-on' : ''}`}>
              {p}
            </button>
          ),
        )}
      </div>
      <button className="btn btn-gold w-full text-lg" disabled={pick === null} onClick={() => onVote(pick!)}>
        {last ? 'Lock my vote' : 'Lock my vote & pass'}
      </button>
    </div>
  );
}

function Scores({ game }: { game: Game }) {
  const r = game.round!;
  const now = roundPoints(r);
  const rows = game.players.map((name, i) => ({ name, i, total: game.scores[i] ?? 0, plus: now[i] ?? 0 })).sort((a, b) => b.total - a.total || a.i - b.i);
  if (!r.votes.length && !rows.some((x) => x.total)) return null;
  return (
    <section className="card p-4" data-testid="draw-scores">
      <h2 className="eyebrow mb-2">Scores</h2>
      {isTwist(r) && r.votes.length > 0 && <p className="mb-2 text-sm text-mute">A twist round: no points this time.</p>}
      <ol className="space-y-1.5">
        {rows.map((x) => (
          <li key={x.i} className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-2">
            <span className="min-w-0 break-words font-semibold">
              {x.total > 0 && x.total === rows[0].total && '👑 '}
              {x.name}
            </span>
            <span className="shrink-0">
              {x.plus > 0 && <span className="mr-3 text-sm font-bold text-ok">+{x.plus}</span>}
              <b className="text-lg text-gold">{x.total}</b>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Play({ game, setGame }: { game: Game; setGame: (g: Game | null) => void }) {
  const confirm = useConfirm();
  const [newName, setNewName] = useState('');
  const r = game.round!;
  const total = game.players.length;
  const who = game.players[r.seen];
  const isImp = r.imposters.includes(r.seen);
  // Counted against the players in THIS round: someone added on the reveal screen wasn't in it.
  const everyone = r.imposters.length === r.size;
  const lonely = !everyone && r.imposters.length === r.size - 1 && r.size > 2 ? game.players.slice(0, r.size).find((_, i) => !r.imposters.includes(i)) : null;
  const set = (patch: Partial<Game>) => setGame({ ...game, ...patch });
  const nextPlayer = () => (r.seen + 1 >= r.size ? set({ stage: 'draw' }) : set({ stage: 'pass', round: { ...r, seen: r.seen + 1 } }));
  /** The one way into the reveal: the round's points are added here, once. */
  const reveal = (round: Round) => {
    const plus = roundPoints(round);
    setGame({ ...game, round, stage: 'reveal', scores: game.players.map((_, i) => (game.scores[i] ?? 0) + (plus[i] ?? 0)) });
  };
  const castVote = (target: number) => {
    const round = { ...r, votes: [...r.votes, target] };
    if (round.votes.length < r.size) set({ round });
    else if (caught(round).length) set({ round, stage: 'chance' });
    else reveal(round);
  };
  // The show has a sound: a chime per vote, suspense when someone is caught, a gong as the name drops.
  const { play } = useFx();
  const heard = useRef(`${game.stage}${r.votes.length}`);
  useEffect(() => {
    const now = `${game.stage}${r.votes.length}`;
    if (heard.current === now) return; // a reload stays quiet
    heard.current = now;
    if (game.stage === 'vote' && r.votes.length) play('seal');
    if (game.stage === 'chance') play('clash');
    if (game.stage !== 'reveal') return;
    play('riser');
    const t = setTimeout(() => play('gong'), 1600);
    return () => clearTimeout(t);
  }, [game.stage, r.votes.length]);
  const namesOf = (list: number[]) => list.map((i) => game.players[i]).join(' & ');
  const stop = async () => {
    if (await confirm({ title: 'Stop the game?', body: 'This ends the game for everyone.', confirm: 'Stop' })) setGame(null);
  };
  const addPlayer = () => {
    const name = newName.trim() || `Player ${total + 1}`;
    setGame({ ...game, players: [...game.players, name] });
    setNewName('');
  };

  return (
    <div className="space-y-4 pt-2">
      <div className="flex items-center justify-between gap-2">
        <span className="chip">Round {r.n}</span>
        {/* In a Mix game the category is itself a clue: it stays hidden until the reveal. */}
        <span className="chip">{game.deck === 'mix' && game.stage !== 'reveal' ? '🎲 Mix' : r.deck === 'bollywood' ? '🎬 Filmy' : '🤪 Quirky'}</span>
        <span className="chip">👥 {total}</span>
      </div>

      {game.stage === 'pass' && (
        <div className="card panel-open flex min-h-[60dvh] flex-col items-center justify-center gap-5 p-6 text-center" data-testid="draw-pass">
          <ol className="flex flex-wrap justify-center gap-1.5" aria-label="Who has looked">
            {game.players.slice(0, r.size).map((p, i) => (
              <li key={i} className={`h-2 w-2 rounded-full ${i < r.seen ? 'bg-gold' : i === r.seen ? 'bg-bone ring-2 ring-gold/50' : 'bg-white/15'}`} title={p} />
            ))}
          </ol>
          <p className="eyebrow">Pass the phone to</p>
          <div className="draw-avatar" aria-hidden="true">
            {Array.from(who)[0]?.toUpperCase()}
          </div>
          <p className="brand-title break-words text-5xl font-black">{who}</p>
          <p className="text-mute">Everyone else — look away! 🙈</p>
          <button className="btn btn-gold w-full max-w-xs text-lg" onClick={() => set({ stage: 'peek' })}>
            I’m {who}, show my word
          </button>
          <p className="text-xs text-mute">
            {r.seen + 1} of {r.size}
          </p>
        </div>
      )}

      {game.stage === 'peek' && (
        <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-5 text-center" data-testid="draw-peek">
          <SecretPaper word={isImp ? null : r.word} hint={game.hints ? r.hint : null} />
          <button className="btn btn-primary w-full max-w-xs text-lg" onClick={nextPlayer}>
            Got it, hide &amp; pass
          </button>
        </div>
      )}

      {game.stage === 'draw' && (
        <div className="card panel-open flex min-h-[55dvh] flex-col items-center justify-center gap-5 p-6 text-center" data-testid="draw-drawing">
          <DrawMark size={110} />
          <p className="brand-title text-4xl font-black">Everyone, draw!</p>
          <p className="text-mute">Then show your drawings and talk it out. When you’re ready, everyone votes in secret on this phone.</p>
          <DrawClock />
          <button className="btn btn-gold w-full max-w-xs text-lg" onClick={() => set({ stage: 'vote' })}>
            🗳️ Start the vote
          </button>
          <button className="text-sm text-mute underline underline-offset-4" onClick={() => reveal(r)}>
            Skip the vote and reveal
          </button>
        </div>
      )}

      {game.stage === 'vote' && <Ballot key={r.votes.length} players={game.players.slice(0, r.size)} voter={r.votes.length} last={r.votes.length === r.size - 1} onVote={castVote} />}

      {game.stage === 'chance' && (
        <div className="imposter-card panel-open space-y-4 p-6 text-center" data-testid="draw-chance">
          <p className="text-sm uppercase tracking-[0.25em] text-ember">Caught!</p>
          <p className="brand-title break-words text-4xl font-black">{namesOf(caught(r))}</p>
          <p className="text-lg">One last chance: say the word out loud. Get it right and you steal the win!</p>
          <p className="text-sm text-mute">Everyone else: don’t give it away. Was it right?</p>
          <div className="grid grid-cols-2 gap-3">
            <button className="btn btn-gold min-h-14" onClick={() => reveal({ ...r, steal: true })}>
              ✅ Right, stolen!
            </button>
            <button className="btn btn-ghost min-h-14" onClick={() => reveal(r)}>
              ❌ Wrong
            </button>
          </div>
        </div>
      )}

      {game.stage === 'reveal' && (
        <div className="space-y-4" data-testid="draw-reveal">
          <div className="paper anim-pop px-6 pb-6 pt-5 text-center">
            <p className="paper-eyebrow">The word was</p>
            <p className="paper-word !text-4xl">{r.word}</p>
            {game.hints && <p className="mt-2 text-sm text-[#6b5d4c]">Imposter’s hint: {r.hint}</p>}
          </div>
          {/* The word first, a held breath, then the name. */}
          <div className="imposter-card stamp-drop p-5 text-center" style={{ animationDelay: '1.4s' }}>
            {everyone ? (
              <>
                <p className="text-6xl" aria-hidden="true">
                  😈
                </p>
                <p className="brand-title mt-1 text-3xl font-black !text-[#ffb4ac]">Everyone was the imposter!</p>
                <p className="mt-1 text-mute">Nobody had the word. Look at those drawings…</p>
              </>
            ) : lonely ? (
              <>
                <p className="text-sm uppercase tracking-[0.25em] text-ember">Plot twist</p>
                <p className="brand-title mt-2 text-3xl font-black !text-[#ffb4ac]">Everyone except {lonely} was the imposter!</p>
                <p className="mt-1 text-mute">{lonely} was the only one who knew the word.</p>
              </>
            ) : (
              <>
                <p className="text-sm uppercase tracking-[0.25em] text-ember">{r.imposters.length === 1 ? 'The imposter was' : `The ${r.imposters.length} imposters were`}</p>
                <p className="brand-title mt-2 text-3xl font-black">{namesOf(r.imposters)}</p>
              </>
            )}
            {r.votes.length > 0 && (
              <p className="mt-3 text-sm text-mute" data-testid="draw-verdict">
                The table voted for <b className="text-bone">{namesOf(accused(r))}</b>.{' '}
                {!isTwist(r) && (r.steal ? 'Caught, but they knew the word and stole the win!' : caught(r).length ? 'Caught!' : 'The imposter got away!')}
              </p>
            )}
          </div>

          {/* After the name has landed: the points would give it away. */}
          <div className="stamp-drop space-y-4" style={{ animationDelay: '2.6s' }}>
            <Scores game={game} />
            <button className="btn btn-gold w-full text-lg" onClick={() => set({ stage: 'next' })}>
              Next round →
            </button>
          </div>
        </div>
      )}

      {game.stage === 'next' && (
        <div className="panel-open space-y-4" data-testid="draw-next">
          <p className="brand-title text-center text-3xl font-black">Round {r.n + 1}</p>
          <div className="card space-y-3 p-4">
            {game.mode === 'choose' ? (
              <>
                <p className="text-sm font-medium">Next round: how many imposters?</p>
                <PickChips value={game.pick} players={total} onChange={(p) => set({ pick: p })} />
              </>
            ) : (
              <p className="text-sm text-mute">🎲 The game picks the next imposters.</p>
            )}
            <button className="text-xs text-gold underline underline-offset-4" onClick={() => set(game.mode === 'auto' ? { mode: 'choose' } : { mode: 'auto', auto: freshAuto() })}>
              {game.mode === 'auto' ? 'Let me choose instead' : 'Switch to Surprise me'}
            </button>
          </div>

          <form
            className="card flex gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              addPlayer();
            }}
          >
            <input className="field min-w-0 flex-1" value={newName} maxLength={16} onChange={(e) => setNewName(e.target.value)} placeholder="New player’s name" aria-label="New player’s name" />
            <button className="btn btn-ghost shrink-0" aria-label="+ Add a player">+ Add</button>
          </form>
          <p className="text-center text-xs text-mute">{game.players.join(' · ')}</p>
          <button className="btn btn-gold w-full text-lg" onClick={() => setGame(newRound(pickFits(game.pick, total) ? game : { ...game, pick: 1 }))}>
            Start round {r.n + 1}
          </button>
        </div>
      )}

      <div className="text-center">
        <button className="text-xs text-mute underline" onClick={stop}>
          Stop game
        </button>
      </div>
    </div>
  );
}
