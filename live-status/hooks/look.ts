// Colours, and the small pictures: a pixel worker for each role and the
// timeline's circles.
export const C = {
  card: '#2b2b29',
  track: '#434340',
  text: '#eeece6',
  muted: '#9a9891',
  green: '#5fcf98',
  orange: '#f08b68',
  yellow: '#f2bb4c',
  blue: '#76abef',
  red: '#e5675f',
  waitCard: '#3a321f',
  orangeCard: '#50342b',
  blueCard: '#2c3b4e',
  ink: '#2b2418',
  shade: '#1d1d1c',
  edge: '#6b6a64',
}

export const ROLE_COLOR: Record<string, string> = {
  lead: C.orange,
  artist: '#bfd24f',
  sound: '#e2a157',
  developer: '#bd8ff0',
  tester: C.green,
  reviewer: '#e58fb4',
  scout: C.blue,
  planner: C.yellow,
  writer: '#7fd0d6',
}

const SCENE: Record<string, string> = {
  lead: '#4a332d', artist: '#3f452a', sound: '#463b2b', developer: '#3d3547', tester: '#29453a',
  reviewer: '#47323c', scout: '#2c3a4b', planner: '#483d25', writer: '#2b4345',
}

const BODY = '#d97757'
const DARK = '#1d1b1a'

// [x, y, width, height, colour] on a grid of 28 by 19.
type Px = [number, number, number, number, string]
const px = (list: Px[]) => list.map(([x, y, w, h, c]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`).join('')

const WORKER: Px[] = [
  [7, 5, 10, 8, BODY], [5, 8, 2, 2, BODY], [17, 8, 2, 2, BODY],
  [8, 13, 1, 3, BODY], [10, 13, 1, 3, BODY], [13, 13, 1, 3, BODY], [15, 13, 1, 3, BODY],
  [9, 7, 1, 2, DARK], [14, 7, 1, 2, DARK],
]

// What each role wears, and what stands beside it.
const KIT: Record<string, { worn: Px[]; prop: Px[] }> = {
  lead: {
    worn: [[9, 3, 6, 2, '#f2c14e'], [9, 2, 1, 1, '#f2c14e'], [11.5, 2, 1, 1, '#f2c14e'], [14, 2, 1, 1, '#f2c14e']],
    prop: [[21, 13, 4, 3, '#3f7fd6'], [25, 13.5, 1, 2, '#3f7fd6'], [22, 11, 0.6, 1.2, '#b9b6ae'], [23.6, 10.4, 0.6, 1.2, '#b9b6ae']],
  },
  artist: {
    worn: [[8, 3.5, 9, 1.5, '#b23a55'], [10, 2.5, 6, 1, '#b23a55']],
    prop: [[20, 8, 7, 5, '#f4f1ea'], [21, 9, 2, 1.5, '#76abef'], [24, 9, 2, 1, '#e5675f'], [22, 11, 3, 1, '#f2c14e'], [21, 13, 0.7, 3, '#8a6a4a'], [25.3, 13, 0.7, 3, '#8a6a4a']],
  },
  sound: {
    worn: [[8, 3.8, 8, 1.2, '#f2c14e'], [6, 5.5, 1.5, 3, '#f2c14e'], [16.5, 5.5, 1.5, 3, '#f2c14e']],
    prop: [[21, 9, 5, 7, '#33363c'], [22.5, 10, 2, 1.6, '#76abef'], [22, 12.4, 3, 2.6, '#e2a157'], [21, 4, 0.7, 3, '#e2a157'], [20, 6.4, 1.4, 1, '#e2a157'], [24.5, 3, 0.7, 3, '#e2a157'], [23.5, 5.4, 1.4, 1, '#e2a157']],
  },
  developer: {
    worn: [[8, 4, 4, 1.4, '#e04f4f'], [12, 4, 4, 1.4, '#76abef'], [11.6, 2.8, 0.8, 1.2, '#b9b6ae'], [9, 2.2, 6, 0.7, '#6fbf8b']],
    prop: [[20, 11, 7, 4.4, DARK], [21, 12, 1, 1, '#eeece6'], [23, 12, 2.5, 0.8, C.green], [22, 13.6, 3, 0.8, '#bd8ff0'], [19.5, 15.4, 8, 0.7, '#b9b6ae']],
  },
  tester: {
    worn: [[8, 6.5, 3.4, 3, '#cfd3d6'], [12.6, 6.5, 3.4, 3, '#cfd3d6'], [11.4, 7.4, 1.2, 0.8, '#cfd3d6'], [9, 7.3, 1.4, 1.4, DARK], [13.6, 7.3, 1.4, 1.4, DARK], [7, 11, 4, 2, '#f4f1ea'], [13, 11, 4, 2, '#f4f1ea']],
    prop: [[22.5, 8, 2, 3, '#d5efe6'], [21.5, 11, 4, 2, '#d5efe6'], [20.5, 13, 6, 3, C.green]],
  },
  reviewer: {
    worn: [[8, 6.6, 3.4, 0.7, DARK], [12.6, 6.6, 3.4, 0.7, DARK], [8, 3.6, 8, 1.4, '#5a5560']],
    prop: [[20.5, 8, 6, 8, '#f4f1ea'], [21.5, 9.5, 4, 0.7, '#8b8880'], [21.5, 11.2, 4, 0.7, '#8b8880'], [21.5, 12.9, 2, 0.7, C.red]],
  },
  scout: {
    worn: [[7, 4, 10, 1, '#a88955'], [9, 2.4, 6, 1.6, '#a88955']],
    prop: [[21, 8, 5, 1, '#eeece6'], [21, 12, 5, 1, '#eeece6'], [20, 9, 1, 3, '#eeece6'], [26, 9, 1, 3, '#eeece6'], [21, 9, 5, 3, '#4d6f9a'], [21, 13, 1.2, 3, '#a88955']],
  },
  planner: {
    worn: [[8, 3.4, 8, 1.6, '#f2bb4c'], [7, 4.6, 10, 0.7, '#f2bb4c']],
    prop: [[20, 9, 7, 6, '#4f7fb8'], [21, 10, 3, 0.6, '#eeece6'], [21, 10, 0.6, 3.5, '#eeece6'], [23.4, 12, 2.6, 0.6, '#eeece6']],
  },
  writer: {
    worn: [[15.5, 2, 1, 4, '#eeece6'], [16.3, 1.4, 1, 3, '#7fd0d6']],
    prop: [[20, 12, 3.4, 4, '#f4f1ea'], [23.6, 12, 3.4, 4, '#e2ddd0'], [20.6, 13, 2.2, 0.5, '#8b8880'], [20.6, 14.2, 2.2, 0.5, '#8b8880']],
  },
}

// What agents of one role wear in place of its own hat: `a` is the look's
// colour, `b` its second one. Some have something on the face or neck too.
const OUTFITS: ((a: string, b: string) => Px[])[] = [
  // Baseball cap and scarf
  (a, b) => [[8, 3, 8, 2, a], [16, 4.2, 3.5, 0.8, b], [7, 10.8, 10, 1.3, b], [14, 12, 1.6, 2.2, b]],
  // Bobble hat
  (a, b) => [[8, 2.6, 8, 1.8, a], [7.5, 4.2, 9, 1.1, b], [11, 1, 2, 1.7, b]],
  // Top hat and bow tie
  (a, b) => [[9, 0.6, 6, 3.6, a], [9, 3, 6, 0.8, b], [7, 4.2, 10, 0.9, a], [10, 11, 1.6, 1.4, b], [12.4, 11, 1.6, 1.4, b], [11.5, 11.4, 1, 0.6, a]],
  // Party hat
  (a, b) => [[8.5, 4, 7, 1.1, a], [9.5, 2.9, 5, 1.1, b], [10.5, 1.8, 3, 1.1, a], [11.5, 0.6, 1, 1.2, b]],
  // Mohawk and moustache
  (a, b) => [[8.5, 3.5, 1.2, 1.5, a], [10.2, 2.2, 1.2, 2.8, b], [11.9, 1.2, 1.2, 3.800, a], [13.6, 2.2, 1.2, 2.8, b], [9.500, 10, 2.3, 0.9, DARK], [12.2, 10, 2.3, 0.9, DARK]],
]
const LOOKS: { a: string; b: string; scene: string }[] = [
  { a: '#4f8fe0', b: '#f2c14e', scene: '#2b3a4d' },
  { a: '#d9527a', b: '#f4f1ea', scene: '#4a2f3b' },
  { a: '#d8d3c7', b: '#2f9e6b', scene: '#2b4538' },
  { a: '#8d6be0', b: '#f2c14e', scene: '#4a4027' },
  { a: '#35b3b8', b: '#bfd24f', scene: '#2a4447' },
]

/**
 * A role's pixel worker; it bobs while at work, unless the person asked for less
 * motion. `look` 0 is the role's own; the rest change its hat, colours and
 * backdrop and keep what stands beside it, which says what it does.
 */
export function avatar(role: string, isWorking: boolean, look = 0): string {
  const own = KIT[role] ?? KIT.developer!
  // Past the last look a hat comes back in another look's colours.
  const at = look - 1
  const colours = look > 0 ? LOOKS[(at + Math.floor(at / LOOKS.length)) % LOOKS.length]! : null
  const kit = colours
    ? { prop: own.prop, worn: [...own.worn.filter(([x, y, , h]) => y + h > 5.6 || x > 15), ...OUTFITS[at % OUTFITS.length]!(colours.a, colours.b)] }
    : own
  const style = isWorking
    ? '<style>@keyframes bob{50%{transform:translateY(-0.7px)}}.w{animation:bob 1.1s steps(2,end) infinite}@media (prefers-reduced-motion:reduce){.w{animation:none}}</style>'
    : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="66" viewBox="0 0 28 19">${style}` +
    `<rect width="28" height="19" rx="2.6" fill="${colours?.scene ?? SCENE[role] ?? SCENE.developer}"/>` +
    `<rect x="6" y="16" width="20" height="0.8" fill="#000" opacity="0.18"/>` +
    `<g class="w">${px(WORKER)}${px(kit.worn)}</g>${px(kit.prop)}</svg>`
  )
}

export type Dot = 'done' | 'active' | 'waiting' | 'pending' | 'failed' | 'goal' | 'picked'

const DOTS: Record<Dot, string> = {
  done: `<circle cx="10" cy="10" r="9" fill="${C.green}"/><path d="M6 10.3l2.8 2.8L14.2 7.4" fill="none" stroke="#1f2a24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  active: `<circle cx="10" cy="10" r="8" fill="none" stroke="${C.orange}" stroke-width="2"/><circle cx="10" cy="10" r="4" fill="${C.orange}"/>`,
  waiting: `<circle cx="10" cy="10" r="8" fill="none" stroke="${C.yellow}" stroke-width="2"/><circle cx="10" cy="10" r="4" fill="${C.yellow}"/>`,
  pending: '<circle cx="10" cy="10" r="8" fill="none" stroke="#63625d" stroke-width="2"/>',
  failed: `<circle cx="10" cy="10" r="9" fill="${C.red}"/><path d="M7 7l6 6M13 7l-6 6" stroke="#2a1716" stroke-width="2.2" stroke-linecap="round"/>`,
  picked: `<circle cx="10" cy="10" r="8" fill="none" stroke="${C.blue}" stroke-width="2"/><circle cx="10" cy="10" r="4" fill="${C.blue}"/>`,
  goal: `<circle cx="10" cy="10" r="8" fill="none" stroke="${C.yellow}" stroke-width="2"/><path d="M10 5l1.5 3.2 3.5.4-2.6 2.4.7 3.5-3.1-1.8-3.1 1.8.7-3.5L5 8.600l3.500-.4z" fill="${C.yellow}"/>`,
}

export const dot = (kind: Dot) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">${DOTS[kind]}</svg>`

/** The same circles for a terminal, which draws no pictures. */
export const GLYPH: Record<Dot, [string, string]> = {
  done: ['✓', C.green], active: ['◉', C.orange], waiting: ['◉', C.yellow], pending: ['○', C.muted],
  failed: ['✗', C.red], goal: ['★', C.yellow], picked: ['●', C.blue],
}

const svg = (width: number, height: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`

/** Where a usage bar has got to. */
export const endDot = svg(10, 10, `<circle cx="5" cy="5" r="4.5" fill="${C.blue}"/>`)
/** Holds room and shows nothing. */
export const spacer = svg(9, 1, '')

const TURN = { up: 0, right: 90, down: 180, left: 270 }
export const chevron = (to: keyof typeof TURN, size: number, color = C.muted) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 12 12"><path d="M2.500 7.700L6 4.200l3.500 3.500" fill="none" stroke="${color}" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" transform="rotate(${TURN[to]} 6 6)"/></svg>`

export const bell = (isOn: boolean) =>
  svg(18, 18, `<path d="M9 2.500a4.300 4.300 0 0 0-4.300 4.300v2.900L3.300 12.500h11.400l-1.400-2.800V6.800A4.300 4.300 0 0 0 9 2.500zM7.300 14.700a1.800 1.800 0 0 0 3.400 0" fill="none" stroke="${isOn ? C.orange : C.muted}" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/>${isOn ? '' : `<path d="M3 3l12 12" stroke="${C.muted}" stroke-width="1.500" stroke-linecap="round"/>`}`)
