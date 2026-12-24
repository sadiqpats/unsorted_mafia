import type { Award } from './awards';
import type { DistributionReport } from './distribution';
import type { NightOption } from './engine';
import type { Settings } from './settings';
import type { Alignment, LogEntry, MorningReport, Phase, RoomStatus, StolenAbility, Verdict, WinResult } from './types';

/** What every viewer (including the TV display) may see. Contains NO secrets. */
export interface PublicPlayer {
  id: string;
  name: string;
  seat: number;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  alive: boolean;
  /** Publicly silenced today (only when the house rule announces it). */
  silenced: boolean;
  /** Only set when the role is public: revealed on death (house rule) or at game over. */
  revealedRoleId: string | null;
  deathCause: 'night' | 'vote' | 'host' | null;
  /** URL of the player's photo (public within the room), or null. */
  photo: string | null;
}

export interface PublicGame {
  phase: Phase;
  round: number;
  phaseSeq: number;
  phaseEndsAt: number | null;
  /** Dawn/Night start with a short break: actions open at this time. */
  phaseOpensAt: number | null;
  paused: boolean;
  pausedRemainingMs: number | null;
  nightProgress: { done: number; total: number } | null;
  votingProgress: { done: number; total: number } | null;
  revealProgress: { done: number; total: number } | null;
  runoff: string[] | null;
  pendingTie: string[] | null;
  lastMorning: MorningReport | null;
  lastVerdict: Verdict | null;
  mafiaLeft: { round: number; count: number } | null;
  lastDawn: { round: number; revived: string[] } | null;
  /** Group discussion (only during the Day's discussion): player ids per group, and whether the host has started the talking. */
  groups: { list: string[][]; started: boolean; heldMs: number | null } | null;
  winner: WinResult | null;
  /** Killed in the night that ended the game (the finale opens with them). */
  finalVictims: string[];
  /** When the game ended (server time), so every screen plays the finale in step. */
  endedAt: number | null;
  stats: { suspicion: Record<string, number>; nightKills: number; saves: number; revives: number; voteEliminations: number; investigations: number } | null;
  /** End-of-game awards (only once the game is over). */
  awards: Award[];
  aliveCount: number;
  /** What every phone shows at the top of this phase: public announcements since the previous phase began. */
  news: LogEntry[];
  /** Private notes created after this moment are new for this phase. */
  newsFromAt: number;
}

export interface PublicView {
  kind: 'public' | 'player' | 'host';
  serverNow: number;
  code: string;
  status: RoomStatus;
  hostName: string;
  gamesPlayed: number;
  settings: Settings;
  distribution: DistributionReport;
  players: PublicPlayer[];
  game: PublicGame | null;
  feed: LogEntry[];
}

export interface MeView {
  id: string;
  name: string;
  isHost: boolean;
  alive: boolean;
  roleId: string | null;
  alignment: Alignment | null;
  /** The Godfather who took over the Mafia's hit. */
  heir: boolean;
  abilities: { abilityId: string; source: 'role' | 'stolen'; charges: number | null }[];
  stolen: StolenAbility | null;
  lostAbilities: string[];
  silenced: boolean;
  revealAck: boolean;
  vote: {
    eligible: boolean;
    reason: string | null;
    targets: string[];
    myVote: string | null | undefined; // undefined = not voted
    rallyAvailable: boolean;
    weight: number;
  } | null;
  night: {
    options: NightOption[];
    submitted: Record<string, string | null>;
  } | null;
  /** Mafia members only: who the teammates are (canAct = still holds the Mafia Hit this round). Never the picks. */
  mafia: { team: { id: string; name: string; roleId: string; canAct: boolean }[] } | null;
  /**
   * Tonight's hit, anonymised: everyone voting (Mafia members and a Thief holding the stolen
   * hit) appears as "Mafia 1/2/3…" in an order shuffled every night, so the Thief stays hidden
   * and never learns who the Mafia are. Sent to voters and to living Mafia members.
   */
  hitPlan: {
    slots: { label: string; you: boolean; /** undefined = still choosing; null = skip */ pick?: string | null }[];
    youVote: boolean;
    leaderLabel: string | null;
  } | null;
  /** Godfather only: who the Mafia are (the Mafia never learn who the Godfather is). */
  knownMafia: { id: string; name: string }[] | null;
  /** The Mafia's secret chat (only for its members). The Godfather shows as "Godfather", with no name or photo. */
  /** Who else is typing in the Mafia's chat right now ("Godfather" for him), with ms left. */
  mafiaTyping: { name: string; godfather: boolean; msLeft: number }[] | null;
  mafiaChat: { seq: number; at: number; text: string; name: string; photo: string | null; godfather: boolean; you: boolean }[] | null;
  privateResults: { id: string; round: number; kind: string; text: string; at: number }[];
  allRoles: Record<string, string> | null;
  /** Eliminated players only: their own guess at who the Mafia are. The same for every dead player, whatever they were. */
  ghost: { picks: string[]; max: number } | null;
}

export interface HostPanel {
  /** False when the host is also playing — the dashboard then carries no secrets. */
  secrets: boolean;
  roles: Record<string, string> | null;
  nightActions: { actorId: string; abilityId: string; targetId: string | null }[] | null;
  votes: { voterId: string; targetId: string | null; weight: number }[] | null;
  nightSubmitted: Record<string, boolean>;
  voteSubmitted: Record<string, boolean>;
  log: LogEntry[];
  alignmentAlive: Record<Alignment, number> | null;
  winPreview: WinResult | null;
}

export interface ClientView extends PublicView {
  me: MeView | null;
  host: HostPanel | null;
}
