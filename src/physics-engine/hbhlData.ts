import type { TeamPalette } from './spgWire';
import {
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  splitWireLines,
} from '../wire/wireCodecCore';

export type AgeCoachingTierId = 'u8' | 'u11' | 'u14' | 'u18';

export type HbhlPlayCategory =
  | 'Breakout'
  | 'Neutral'
  | 'Offense'
  | 'Forecheck'
  | 'Defense'
  | 'Power play'
  | 'Penalty kill'
  | 'Restarts & late';

export type HbhlRole = 'C' | 'LW' | 'RW' | 'LD' | 'RD' | 'X';
export type HbhlMoveKind = 'Skate' | 'Carry' | 'Pass' | 'Shot';

export interface AgeCoachingTier {
  id: AgeCoachingTierId;
  label: string;
  ages: string;
  focusTitle: string;
  description: string;
  simTimeScale: number;
  aiReactionMs: number;
  aiSkill: number;
  showPassLanes: boolean;
  showSpacingRing: boolean;
  showPlaybookOverlay: boolean;
  glitchGoalDefenseBoost: number; // Goalie memory boost against repeated solo glitch angles
  teamworkGoalMultiplier: number; // Extra credit when goals come from passes/cycles
  coachPrompts: {
    welcome: string;
    goodPass: string;
    oneTimer: string;
    officeCycle: string;
    glitchWarning: string;
    puckHogWarning: string;
    greatSpacing: string;
  };
}

export const AGE_COACHING_TIERS: Record<AgeCoachingTierId, AgeCoachingTier> = {
  u8: {
    id: 'u8',
    label: 'U8 Mites',
    ages: 'Ages 6–8',
    focusTitle: 'Pass & Share the Ice',
    description:
      'Welcoming pace with glowing open-teammate pass lanes and triangle spacing rings. Kids learn to keep their head up, spread out, and celebrate passing.',
    simTimeScale: 0.74,
    aiReactionMs: 280,
    aiSkill: 0.48,
    showPassLanes: true,
    showSpacingRing: true,
    showPlaybookOverlay: false,
    glitchGoalDefenseBoost: 0.18,
    teamworkGoalMultiplier: 2.0,
    coachPrompts: {
      welcome: 'Coach (U8): Spread out like a triangle and press F to pass to your glowing teammate!',
      goodPass: 'Coach (U8): Awesome pass! Sharing the puck beats the whole defense!',
      oneTimer: 'Coach (U8): PASS-AND-SHOOT! That is real hockey teamwork!',
      officeCycle: 'Coach (U8): Smart move going behind the net to find an open friend!',
      glitchWarning: 'Coach (U8): The goalie remembered that exact spot — try passing to a teammate first!',
      puckHogWarning: 'Coach (U8): Look up! Your teammate is wide open — tap F to pass!',
      greatSpacing: 'Coach (U8): Great spacing! Nobody is bunching up on the puck.',
    },
  },
  u11: {
    id: 'u11',
    label: 'U11 Atoms',
    ages: 'Ages 9–11',
    focusTitle: 'Give-and-Go & Support',
    description:
      'Teaches passing and immediately skating into open slot ice for the return feed, plus banking crisp passes off the yellow kickplate.',
    simTimeScale: 0.86,
    aiReactionMs: 230,
    aiSkill: 0.62,
    showPassLanes: true,
    showSpacingRing: true,
    showPlaybookOverlay: true,
    glitchGoalDefenseBoost: 0.28,
    teamworkGoalMultiplier: 1.75,
    coachPrompts: {
      welcome: 'Coach (U11): Press F to pass, then skate into the slot for a give-and-go one-timer!',
      goodPass: 'Coach (U11): Crisp tape-to-tape! Now jump into open ice to support.',
      oneTimer: 'Coach (U11): Royal Road one-timer! Moving the goalie side-to-side opens the net!',
      officeCycle: 'Coach (U11): Setting up in The Office behind the net — look for the slot pop!',
      glitchWarning: 'Coach (U11): Goalie read your repeat solo shot — move the puck across the seam!',
      puckHogWarning: 'Coach (U11): Two defenders closing in — dish it with F before you get pinched!',
      greatSpacing: 'Coach (U11): Strong triangle support lanes across the offensive zone.',
    },
  },
  u14: {
    id: 'u14',
    label: 'U14 Bantam',
    ages: 'Ages 12–14',
    focusTitle: 'Cycles, Breakouts & F1/F2/F3',
    description:
      'Full HBHL 3D Playbook whiteboard overlays on the ice. Learn arrival-based F1/F2/F3 forechecks, behind-the-net cycles, and defensive Box+1 structure.',
    simTimeScale: 0.95,
    aiReactionMs: 195,
    aiSkill: 0.74,
    showPassLanes: true,
    showSpacingRing: false,
    showPlaybookOverlay: true,
    glitchGoalDefenseBoost: 0.36,
    teamworkGoalMultiplier: 1.5,
    coachPrompts: {
      welcome: 'Coach (U14): Run the active HBHL play on the ice — read the F1/F2/F3 lanes!',
      goodPass: 'Coach (U14): Clean puck movement — defenders are chasing the pass now.',
      oneTimer: 'Coach (U14): Textbook cross-seam one-timer! Goalie had zero chance to square up.',
      officeCycle: 'Coach (U14): Heavy low cycle through The Office — draw the D below the goal line!',
      glitchWarning: 'Coach (U14): Predictable solo angle read by the keeper — cycle low or hit the trailer!',
      puckHogWarning: 'Coach (U14): Over-carrying into traffic — hit your outlet on the wall with F!',
      greatSpacing: 'Coach (U14): Disciplined F3 high-slot coverage — zero odd-man rush risk.',
    },
  },
  u18: {
    id: 'u18',
    label: 'U18 / HBHL Sim',
    ages: 'Ages 15+ · Pro Sim',
    focusTitle: '2-Move Foresight & Club Systems',
    description:
      'Full 60 Hz EUH.Brain parity physics, strict 175ms human reaction parity, zero rubber-banding, whistle-only coaching adjustments, and aggressive anti-glitch goalie adaptation.',
    simTimeScale: 1.0,
    aiReactionMs: 175,
    aiSkill: 0.84,
    showPassLanes: false,
    showSpacingRing: false,
    showPlaybookOverlay: true,
    glitchGoalDefenseBoost: 0.45,
    teamworkGoalMultiplier: 1.35,
    coachPrompts: {
      welcome: 'Coach (HBHL): Full parity sim — read two moves ahead and break the defensive shell.',
      goodPass: 'Coach (HBHL): Sharp seam transfer — shifted the goalie off his angle.',
      oneTimer: 'Coach (HBHL): High-danger Royal Road release! Unstoppable puck movement.',
      officeCycle: 'Coach (HBHL): Gretzky Office feed out front — textbook 2-move lookahead!',
      glitchWarning: 'Coach (HBHL): Goalie scouted that repeat angle (+45% read) — change the attack layer!',
      puckHogWarning: 'Coach (HBHL): Low-percentage solo carry — move it early to beat the 1-2-2 trap.',
      greatSpacing: 'Coach (HBHL): Tight five-man structure and puck support.',
    },
  },
};

export interface HbhlClubBlueprint {
  abbr: string;
  name: string;
  styleGroup: 'West Coast Express' | 'Rush Snipers' | 'Defensive Shutdown' | 'Balanced';
  identity: string;
  forecheck: '2-1-2' | '1-2-2' | '1-1-3' | '2-3';
  dzone: 'Zone 1-2-2' | 'Box + 1' | 'Man-to-Man';
  breakout: 'Board Outlet' | 'D-to-D Reverse' | 'Center Swing';
  intensity: number; // 1..5
  behindNetWeight: number;
  crossSeamWeight: number;
  palette: TeamPalette;
}

export const HBHL_CLUBS: HbhlClubBlueprint[] = [
  {
    abbr: 'VAN',
    name: 'Vancouver Breakers',
    styleGroup: 'West Coast Express',
    identity: 'Heavy low cycle & 2.4× behind-the-net Office orchestration.',
    forecheck: '2-1-2',
    dzone: 'Zone 1-2-2',
    breakout: 'D-to-D Reverse',
    intensity: 3,
    behindNetWeight: 2.4,
    crossSeamWeight: 1.4,
    palette: { name: 'Vancouver Breakers', abbr: 'VAN', primary: '#1d4ed8', secondary: '#f8fafc', accent: '#10b981' },
  },
  {
    abbr: 'VIC',
    name: 'Victoria Vengeance',
    styleGroup: 'West Coast Express',
    identity: 'Relentless wall battles, low-switch pops, and net-front traffic.',
    forecheck: '2-1-2',
    dzone: 'Man-to-Man',
    breakout: 'Board Outlet',
    intensity: 4,
    behindNetWeight: 2.3,
    crossSeamWeight: 1.3,
    palette: { name: 'Victoria Vengeance', abbr: 'VIC', primary: '#0f766e', secondary: '#f0fdfa', accent: '#f59e0b' },
  },
  {
    abbr: 'TOR',
    name: 'Toronto Voltage',
    styleGroup: 'Rush Snipers',
    identity: 'North-south speed, stretch seams, and Royal Road one-timers.',
    forecheck: '2-1-2',
    dzone: 'Zone 1-2-2',
    breakout: 'Center Swing',
    intensity: 3,
    behindNetWeight: 1.1,
    crossSeamWeight: 2.3,
    palette: { name: 'Toronto Voltage', abbr: 'TOR', primary: '#2563eb', secondary: '#ffffff', accent: '#38bdf8' },
  },
  {
    abbr: 'EDM',
    name: 'Edmonton Aurora',
    styleGroup: 'Rush Snipers',
    identity: 'Blistering transition pace, high-slot seam cuts, and lethal rush lanes.',
    forecheck: '2-1-2',
    dzone: 'Zone 1-2-2',
    breakout: 'Center Swing',
    intensity: 4,
    behindNetWeight: 1.2,
    crossSeamWeight: 2.4,
    palette: { name: 'Edmonton Aurora', abbr: 'EDM', primary: '#ea580c', secondary: '#fff7ed', accent: '#38bdf8' },
  },
  {
    abbr: 'OTT',
    name: 'Ottawa Sentinels',
    styleGroup: 'Defensive Shutdown',
    identity: '1-1-3 neutral trap, Box+1 slot protection, and crisp counter-attacks.',
    forecheck: '1-1-3',
    dzone: 'Box + 1',
    breakout: 'Board Outlet',
    intensity: 3,
    behindNetWeight: 1.3,
    crossSeamWeight: 1.2,
    palette: { name: 'Ottawa Sentinels', abbr: 'OTT', primary: '#b91c1c', secondary: '#fef2f2', accent: '#eab308' },
  },
  {
    abbr: 'WPG',
    name: 'Winnipeg Frost',
    styleGroup: 'Defensive Shutdown',
    identity: 'Strong-side lock, disciplined F3 high safety, and heavy board checks.',
    forecheck: '1-2-2',
    dzone: 'Zone 1-2-2',
    breakout: 'D-to-D Reverse',
    intensity: 4,
    behindNetWeight: 1.4,
    crossSeamWeight: 1.3,
    palette: { name: 'Winnipeg Frost', abbr: 'WPG', primary: '#1e3a8a', secondary: '#eff6ff', accent: '#94a3b8' },
  },
  {
    abbr: 'CGY',
    name: 'Calgary Ironhorses',
    styleGroup: 'Balanced',
    identity: 'Heavy two-way workhorses blending board-wall cycles with straight-line drives.',
    forecheck: '1-2-2',
    dzone: 'Man-to-Man',
    breakout: 'Board Outlet',
    intensity: 4,
    behindNetWeight: 1.7,
    crossSeamWeight: 1.6,
    palette: { name: 'Calgary Ironhorses', abbr: 'CGY', primary: '#dc2626', secondary: '#fef2f2', accent: '#facc15' },
  },
  {
    abbr: 'SAS',
    name: 'Saskatoon Stags',
    styleGroup: 'Balanced',
    identity: 'Zero superstars, +0.012 depth across all 13 skaters — pure five-man teamwork.',
    forecheck: '1-2-2',
    dzone: 'Zone 1-2-2',
    breakout: 'Center Swing',
    intensity: 3,
    behindNetWeight: 1.6,
    crossSeamWeight: 1.7,
    palette: { name: 'Saskatoon Stags', abbr: 'SAS', primary: '#15803d', secondary: '#f0fdf4', accent: '#fbbf24' },
  },
];

export interface HbhlPlayOption {
  index: number;
  label: string;
  when: string;
}

export interface HbhlPlayFrame {
  index: number;
  label: string;
  puck: [number, number]; // HBHL feet: X in [-100, 100], Y in [-42.5, 42.5]
  positions: Record<Exclude<HbhlRole, 'X'>, [number, number]>;
}

export interface HbhlPlayMove {
  step: number;
  kind: HbhlMoveKind;
  option: number;
  role: Exclude<HbhlRole, 'X'>;
  path: [number, number][]; // HBHL feet
}

export interface HbhlPlay {
  id: string;
  name: string;
  category: HbhlPlayCategory;
  manpower: string;
  trigger: string;
  fallback: string;
  minAgeTier: AgeCoachingTierId;
  lessonSummary: string;
  options: HbhlPlayOption[];
  frames: HbhlPlayFrame[];
  moves: HbhlPlayMove[];
}

/**
 * Exact HBHL Play-Wire Symbolic Grammar (~140 tokens)
 * Units: feet, Origin: center ice (0,0), Own net left (-89), Attacking right (+89), HalfWidth = 42.5
 */
export const SIGNATURE_HBHL_PLAYS: HbhlPlay[] = [
  {
    id: 'the-office',
    name: 'The Office (Behind-the-Net Feed)',
    category: 'Offense',
    manpower: '5v5',
    trigger: 'Center controls puck behind attacking goal line (X > 89)',
    fallback: 'Cycle up half-wall to LD at blue line',
    minAgeTier: 'u11',
    lessonSummary:
      'Pulls defenders below the goal line so the weak-side winger pops open in the Royal Road slot.',
    options: [
      { index: 1, label: 'Slot One-Timer Feed', when: 'RW slips behind weak-side D' },
      { index: 2, label: 'Low-to-High Point Bomb', when: 'Slot is boxed out' },
    ],
    frames: [
      {
        index: 1,
        label: 'Set up behind net',
        puck: [93, 4],
        positions: { C: [93, 4], LW: [81, -18], RW: [72, 16], LD: [36, -24], RD: [36, 22] },
      },
      {
        index: 2,
        label: 'Pop to high slot',
        puck: [76, 3],
        positions: { C: [92, -6], LW: [82, -10], RW: [76, 3], LD: [38, -18], RD: [42, 20] },
      },
    ],
    moves: [
      { step: 1, kind: 'Carry', option: 1, role: 'C', path: [[84, 24], [93, 12], [93, 2]] },
      { step: 2, kind: 'Skate', option: 1, role: 'RW', path: [[66, 22], [74, 14], [76, 3]] },
      { step: 3, kind: 'Pass', option: 1, role: 'C', path: [[93, 2], [76, 3]] },
      { step: 4, kind: 'Shot', option: 1, role: 'RW', path: [[76, 3], [89, -1.5]] },
    ],
  },
  {
    id: 'chip-wrap',
    name: 'Chip & Wrap (Kickplate Rim)',
    category: 'Offense',
    manpower: '5v5',
    trigger: 'Defender steps up at attacking blue line wall',
    fallback: 'F2 seals weak-side corner rim',
    minAgeTier: 'u11',
    lessonSummary:
      'Uses the crisp yellow kickplate (88% tangential speed) to beat a pinching defender and feed the far post.',
    options: [
      { index: 1, label: 'Hard Kickplate Rim', when: 'Strong-side D pinches the boards' },
      { index: 2, label: 'Far-Post Wrap Feed', when: 'LW wins the rim race cleanly' },
    ],
    frames: [
      {
        index: 1,
        label: 'Blue-line kickplate chip',
        puck: [34, 38],
        positions: { C: [42, 4], LW: [46, -24], RW: [34, 38], LD: [18, -18], RD: [20, 22] },
      },
      {
        index: 2,
        label: 'Weak-side rim recovery',
        puck: [92, -28],
        positions: { C: [76, 4], LW: [92, -28], RW: [64, 26], LD: [34, -22], RD: [36, 20] },
      },
    ],
    moves: [
      { step: 1, kind: 'Pass', option: 1, role: 'RW', path: [[34, 38], [86, 40], [96, 12], [92, -28]] },
      { step: 2, kind: 'Skate', option: 1, role: 'LW', path: [[46, -24], [74, -30], [92, -28]] },
      { step: 3, kind: 'Pass', option: 2, role: 'LW', path: [[92, -28], [76, 4]] },
      { step: 4, kind: 'Shot', option: 2, role: 'C', path: [[76, 4], [89, 1.5]] },
    ],
  },
  {
    id: 'low-switch-pop',
    name: 'Low Switch Pop (Cycle Triangle)',
    category: 'Offense',
    manpower: '5v5',
    trigger: 'Strong-side corner board battle won by LW',
    fallback: 'Reset to LD at left point',
    minAgeTier: 'u8',
    lessonSummary:
      'Classic 3-player passing triangle: pass down the wall, rotate high, and reward the open skater cutting through the seam.',
    options: [
      { index: 1, label: 'Corner-to-Half-Wall Switch', when: 'Defender follows carrier low' },
      { index: 2, label: 'Cross-Ice Seam One-Timer', when: 'Weak-side lane opens' },
    ],
    frames: [
      {
        index: 1,
        label: 'Corner scissor switch',
        puck: [84, -34],
        positions: { C: [68, -28], LW: [84, -34], RW: [70, 14], LD: [34, -24], RD: [34, 20] },
      },
      {
        index: 2,
        label: 'Seam pop to RW',
        puck: [72, 12],
        positions: { C: [82, -26], LW: [62, -22], RW: [72, 12], LD: [36, -20], RD: [38, 18] },
      },
    ],
    moves: [
      { step: 1, kind: 'Pass', option: 1, role: 'LW', path: [[84, -34], [64, -26]] },
      { step: 2, kind: 'Skate', option: 1, role: 'LW', path: [[84, -34], [72, -16], [66, -12]] },
      { step: 3, kind: 'Pass', option: 2, role: 'C', path: [[64, -26], [72, 12]] },
      { step: 4, kind: 'Shot', option: 2, role: 'RW', path: [[72, 12], [89, -1]] },
    ],
  },
  {
    id: 'board-outlet',
    name: 'Board Outlet Breakout',
    category: 'Breakout',
    manpower: '5v5',
    trigger: 'LD retrieves loose puck behind own net under F1 pressure',
    fallback: 'D-to-D reverse behind the cage to RD',
    minAgeTier: 'u8',
    lessonSummary:
      'Teaches kids how to break out together: D rims to the hash-mark winger, winger bumps middle to the streaking center.',
    options: [
      { index: 1, label: 'Wall Winger to Center Swing', when: 'Strong-side boards are clear' },
      { index: 2, label: 'D-to-D Behind-Net Reverse', when: 'F1 seals strong-side wall' },
    ],
    frames: [
      {
        index: 1,
        label: 'Defensive retrieval',
        puck: [-82, -26],
        positions: { C: [-52, -4], LW: [-58, -36], RW: [-34, 26], LD: [-82, -26], RD: [-84, 14] },
      },
      {
        index: 2,
        label: 'Middle lane breakout',
        puck: [-18, -6],
        positions: { C: [-18, -6], LW: [-42, -34], RW: [8, 24], LD: [-64, -20], RD: [-62, 14] },
      },
    ],
    moves: [
      { step: 1, kind: 'Pass', option: 1, role: 'LD', path: [[-82, -26], [-58, -36]] },
      { step: 2, kind: 'Skate', option: 1, role: 'C', path: [[-52, -4], [-40, -14], [-18, -6]] },
      { step: 3, kind: 'Pass', option: 1, role: 'LW', path: [[-58, -36], [-18, -6]] },
      { step: 4, kind: 'Carry', option: 1, role: 'C', path: [[-18, -6], [12, 2], [32, 6]] },
    ],
  },
  {
    id: 'forecheck-212',
    name: 'Arrival 2-1-2 Forecheck (F1/F2/F3)',
    category: 'Forecheck',
    manpower: '5v5',
    trigger: 'Opponent D recovers rim in defensive corner',
    fallback: 'F3 stays above X = 32 safety gate',
    minAgeTier: 'u14',
    lessonSummary:
      'F1 angles the puck carrier, F2 seals the wall outlet, and F3 holds the high slot safety gate so no breakaway is given up.',
    options: [
      { index: 1, label: 'F1 Pressure + F2 Wall Seal', when: 'Puck stays below goal line' },
      { index: 2, label: 'F3 High-Slot Turnover Shot', when: 'Forced errant pass up middle' },
    ],
    frames: [
      {
        index: 1,
        label: 'F1/F2/F3 arrival trigger',
        puck: [88, 28],
        positions: { C: [78, 24], LW: [52, 2], RW: [64, 36], LD: [30, -16], RD: [32, 22] },
      },
    ],
    moves: [
      { step: 1, kind: 'Skate', option: 1, role: 'C', path: [[64, 16], [84, 26]] },
      { step: 2, kind: 'Skate', option: 1, role: 'RW', path: [[56, 30], [66, 38]] },
      { step: 3, kind: 'Skate', option: 2, role: 'LW', path: [[44, -6], [56, 4]] },
      { step: 4, kind: 'Shot', option: 2, role: 'LW', path: [[56, 4], [89, 0]] },
    ],
  },
];

const VALID_AGE_TIERS = new Set<AgeCoachingTierId>(['u8', 'u11', 'u14', 'u18']);

const VALID_PLAY_CATEGORIES = new Set<HbhlPlayCategory>([
  'Breakout',
  'Neutral',
  'Offense',
  'Forecheck',
  'Defense',
  'Power play',
  'Penalty kill',
  'Restarts & late',
]);

const PLAY_ROLES: readonly Exclude<HbhlRole, 'X'>[] = ['C', 'LW', 'RW', 'LD', 'RD'];
const VALID_PLAY_ROLES = new Set<Exclude<HbhlRole, 'X'>>(PLAY_ROLES);

const PLAY_MOVE_KIND_TO_CODE = new Map<HbhlMoveKind, string>([
  ['Skate', 'S'],
  ['Carry', 'C'],
  ['Pass', 'P'],
  ['Shot', 'H'],
]);

const PLAY_CODE_TO_MOVE_KIND = new Map<string, HbhlMoveKind>([
  ['S', 'Skate'],
  ['C', 'Carry'],
  ['P', 'Pass'],
  ['H', 'Shot'],
]);

function parsePositivePlayInt(raw: string | undefined, fallback: number): number {
  const parsed = parseStrictFiniteNumber(raw);
  if (parsed === null) return fallback;
  const intVal = Math.trunc(parsed);
  return intVal > 0 ? intVal : fallback;
}

function parsePlayCoordPair(raw: string | undefined): [number, number] {
  const [rawX, rawY] = (raw ?? '').split(',');
  return [
    parseStrictFiniteNumber(rawX) ?? 0,
    parseStrictFiniteNumber(rawY) ?? 0,
  ];
}

export function encodePlayWire(play: HbhlPlay): string {
  const lines: string[] = [
    `#${[
      escapeWireField(play.id),
      escapeWireField(play.name),
      escapeWireField(play.category),
      escapeWireField(play.manpower),
      escapeWireField(play.trigger),
      escapeWireField(play.fallback),
      escapeWireField(play.minAgeTier),
      escapeWireField(play.lessonSummary),
    ].join('|')}`,
  ];
  for (const o of play.options) {
    lines.push(
      `O:${fmtWireNumber(o.index, 0)}|${escapeWireField(o.label)}|${escapeWireField(o.when)}`
    );
  }
  for (const f of play.frames) {
    const pos = PLAY_ROLES.map((r) => {
      const pt = f.positions[r];
      return `${fmtWireNumber(pt?.[0] ?? 0)},${fmtWireNumber(pt?.[1] ?? 0)}`;
    }).join(';');
    lines.push(
      `F:${fmtWireNumber(f.index, 0)}|${escapeWireField(f.label)}|${fmtWireNumber(f.puck[0])},${fmtWireNumber(f.puck[1])}|${pos}`
    );
  }
  for (const m of play.moves) {
    const pts = m.path
      .map(([x, y]) => `${fmtWireNumber(x)},${fmtWireNumber(y)}`)
      .join('>');
    const kindCode = PLAY_MOVE_KIND_TO_CODE.get(m.kind) ?? 'S';
    const role = VALID_PLAY_ROLES.has(m.role) ? m.role : 'C';
    lines.push(
      `M:${fmtWireNumber(m.step, 0)}|${kindCode}|${fmtWireNumber(m.option, 0)}|${role}|${pts}`
    );
  }
  return lines.join('\n');
}

export function parsePlayWire(raw: string): HbhlPlay {
  const base: HbhlPlay = {
    id: 'custom-play',
    name: 'Custom HBHL Play',
    category: 'Offense',
    manpower: '5v5',
    trigger: '',
    fallback: '',
    minAgeTier: 'u11',
    lessonSummary: '',
    options: [],
    frames: [],
    moves: [],
  };

  for (const line of splitWireLines(raw)) {
    if (line.startsWith('#')) {
      const [
        rawId,
        rawName,
        rawCategory,
        rawManpower,
        rawTrigger,
        rawFallback,
        rawMinAgeTier,
        rawLessonSummary,
      ] = line.slice(1).split('|');
      const id = decodeTrimmedWireField(rawId);
      const name = decodeTrimmedWireField(rawName);
      const category = decodeTrimmedWireField(rawCategory);
      const manpower = decodeTrimmedWireField(rawManpower);
      const trigger = decodeTrimmedWireField(rawTrigger);
      const fallback = decodeTrimmedWireField(rawFallback);
      const minAgeTier = decodeTrimmedWireField(rawMinAgeTier);
      const lessonSummary = decodeTrimmedWireField(rawLessonSummary);

      if (id) base.id = id;
      if (name) base.name = name;
      if (VALID_PLAY_CATEGORIES.has(category as HbhlPlayCategory)) {
        base.category = category as HbhlPlayCategory;
      }
      if (manpower) base.manpower = manpower;
      if (rawTrigger !== undefined) base.trigger = trigger;
      if (rawFallback !== undefined) base.fallback = fallback;
      if (VALID_AGE_TIERS.has(minAgeTier as AgeCoachingTierId)) {
        base.minAgeTier = minAgeTier as AgeCoachingTierId;
      }
      if (rawLessonSummary !== undefined) base.lessonSummary = lessonSummary;
    } else if (line.startsWith('O:')) {
      const [idx, rawLabel, rawWhen] = line.slice(2).split('|');
      const label = decodeTrimmedWireField(rawLabel);
      const when = decodeTrimmedWireField(rawWhen);
      base.options.push({
        index: parsePositivePlayInt(idx, base.options.length + 1),
        label: label || 'Option',
        when: when || 'Read open lane',
      });
    } else if (line.startsWith('F:')) {
      const [idx, rawLabel, puckStr, rolesStr] = line.slice(2).split('|');
      const label = decodeTrimmedWireField(rawLabel);
      const roleTokens = (rolesStr ?? '').split(';');
      const positions = {} as Record<Exclude<HbhlRole, 'X'>, [number, number]>;
      PLAY_ROLES.forEach((r, i) => {
        positions[r] = parsePlayCoordPair(roleTokens[i]);
      });
      base.frames.push({
        index: parsePositivePlayInt(idx, base.frames.length + 1),
        label: label || 'Frame',
        puck: parsePlayCoordPair(puckStr),
        positions,
      });
    } else if (line.startsWith('M:')) {
      const [step, rawKind, opt, rawRole, pathStr] = line.slice(2).split('|');
      const path: [number, number][] = [];
      for (const seg of (pathStr ?? '').split('>')) {
        const parts = seg.split(',');
        if (parts.length < 2) continue;
        const x = parseStrictFiniteNumber(parts[0]);
        const y = parseStrictFiniteNumber(parts[1]);
        if (x !== null && y !== null) {
          path.push([x, y]);
        }
      }
      const kindToken = decodeTrimmedWireField(rawKind);
      const roleToken = decodeTrimmedWireField(rawRole);
      base.moves.push({
        step: parsePositivePlayInt(step, base.moves.length + 1),
        kind: PLAY_CODE_TO_MOVE_KIND.get(kindToken) ?? 'Skate',
        option: parsePositivePlayInt(opt, 1),
        role: VALID_PLAY_ROLES.has(roleToken as Exclude<HbhlRole, 'X'>)
          ? (roleToken as Exclude<HbhlRole, 'X'>)
          : 'C',
        path,
      });
    }
  }

  return base;
}

/**
 * Exact HBHL Playbook puck-side mirroring (Mirror = [0, 2, 1, 4, 3, 5])
 */
export function mirrorHbhlPlayY(play: HbhlPlay): HbhlPlay {
  const swapRole = (r: Exclude<HbhlRole, 'X'>): Exclude<HbhlRole, 'X'> => {
    if (r === 'LW') return 'RW';
    if (r === 'RW') return 'LW';
    if (r === 'LD') return 'RD';
    if (r === 'RD') return 'LD';
    return 'C';
  };
  return {
    ...play,
    frames: play.frames.map((f) => ({
      ...f,
      puck: [f.puck[0], -f.puck[1]],
      positions: {
        C: [f.positions.C[0], -f.positions.C[1]],
        LW: [f.positions.RW[0], -f.positions.RW[1]],
        RW: [f.positions.LW[0], -f.positions.LW[1]],
        LD: [f.positions.RD[0], -f.positions.RD[1]],
        RD: [f.positions.LD[0], -f.positions.LD[1]],
      },
    })),
    moves: play.moves.map((m) => ({
      ...m,
      role: swapRole(m.role),
      path: m.path.map(([x, y]) => [x, -y]),
    })),
  };
}

/**
 * Maps HBHL exact 200×85 ft rink coordinates (X in [-100,100], Y in [-42.5,42.5])
 * cleanly onto the active 3D arena meter space.
 */
export function hbhlFeetToArenaMeters(
  xFt: number,
  yFt: number,
  arenaLengthM: number,
  arenaWidthM: number
): [number, number] {
  return [(xFt / 100) * (arenaLengthM * 0.5), (yFt / 42.5) * (arenaWidthM * 0.5)];
}

/**
 * Builds the 4 drop-in EUH.Brain JSON export payloads matching Home Barn Hockey 1:1.
 */
export function buildEuhBrainExports(
  plays: HbhlPlay[],
  activePlay: HbhlPlay,
  homeClub: HbhlClubBlueprint,
  ageTier: AgeCoachingTier,
  physicsDials: {
    gravityFt: number;
    puckFriction: number;
    puckDrag: number;
    edgeGrip: number;
    wallRestitution: number;
    reactionMs: number;
  }
) {
  const aaronPlaysJson = {
    schemaVersion: 1,
    units: 'feet',
    orientation: 'own net left, attacking right',
    rink: {
      halfLength: 100,
      halfWidth: 42.5,
      cornerRadius: 28,
      blueLine: 25,
      goalLine: 89,
      creaseRadius: 6,
      postY: 3.0,
      netDepth: 3.5,
      crossbarZ: 4.0,
    },
    roles: ['C', 'LW', 'RW', 'LD', 'RD', 'X'],
    plays: plays.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      manpower: p.manpower,
      trigger: p.trigger,
      fallback: p.fallback,
      options: p.options,
      frames: p.frames,
    })),
  };

  const labPlayJson = {
    schemaVersion: 1,
    team: homeClub.abbr,
    playId: activePlay.id,
    forceOption: 1,
    moves: activePlay.moves.map((m) => ({
      step: m.step,
      kind: m.kind,
      option: m.option,
      role: m.role,
      path: m.path,
    })),
  };

  const coachPlanJson = {
    schemaVersion: 1,
    club: homeClub.abbr,
    clubName: homeClub.name,
    styleGroup: homeClub.styleGroup,
    liveAtChange: false, // Whistle-only coaching invariant
    ageCoachingTier: ageTier.id,
    ageFocus: ageTier.focusTitle,
    dials: {
      intensity: homeClub.intensity,
      forecheck: homeClub.forecheck,
      dzone: homeClub.dzone,
      breakout: homeClub.breakout,
      behindNetWeight: homeClub.behindNetWeight,
      crossSeamWeight: homeClub.crossSeamWeight,
    },
    antiCheatParity: {
      humanReactionFloorMs: ageTier.aiReactionMs,
      zeroHiddenStatBuffs: true,
      glitchGoalDefenseBoost: ageTier.glitchGoalDefenseBoost,
    },
  };

  const physicsDialsJson = {
    schemaVersion: 1,
    tickHz: 60,
    units: 'feet',
    gravity: physicsDials.gravityFt,
    PuckFriction: physicsDials.puckFriction,
    PuckDrag: physicsDials.puckDrag,
    PuckBounce: 0.25,
    KickplateCorSoft: 0.36,
    KickplateCorHard: 0.18,
    KickplateMu: 0.08,
    DasherCorSoft: 0.42,
    DasherCorHard: 0.15,
    DasherMu: 0.2,
    GlassCorSoft: 0.22,
    GlassCorHard: 0.15,
    GlassMu: 0.26,
    PostCorAaa: 0.42,
    NetRoofCor: 0.24,
    NetRoofKeep: 0.78,
    SkateEdgeGrip: physicsDials.edgeGrip,
    SkateEdgeScrub: 0.12,
    ShotMomentumShare: 0.32,
    ShotSlapRecoil: 2.2,
    FaceFlipHyst: 0.6,
    WallRestitutionScaled: physicsDials.wallRestitution,
    AiReactionDelayMs: physicsDials.reactionMs,
  };

  return { aaronPlaysJson, labPlayJson, coachPlanJson, physicsDialsJson };
}
