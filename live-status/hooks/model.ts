// The panel's facts and sums: nothing here draws or reaches the engine.
import type { Agent, CardId, Eta, Limit, Phase, Picture, Roadmap, Status, Step } from '../types'

export const CARDS: CardId[] = ['limits', 'approval', 'agents', 'suggestions', 'pictures', 'roadmap']

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** 7:17, or 1:02:09 past an hour. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** 4 d 2 h, 3 h 12 min, 5 min. */
export function span(ms: number): string {
  const m = Math.max(1, Math.round(ms / MIN))
  if (m < 60) return `${m} min`
  if (m < 24 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
  const h = Math.round(m / 60)
  return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ''}`
}

export function etaText(eta: Eta | undefined, now: number): string {
  if (!eta) return ''
  const left = eta.endsAt - now
  if (left <= 0) return 'longer than expected'
  if (left < 90_000) return `≈ ${Math.max(5, Math.ceil(left / 5000) * 5)} s left`
  return `≈ ${span(left)} left`
}

/** How far through its estimate a run is, held at 95% until it really ends. */
export function etaShare(eta: Eta | undefined, now: number): number | undefined {
  if (!eta || eta.endsAt <= eta.startedAt) return undefined
  return Math.min(0.95, Math.max(0.02, (now - eta.startedAt) / (eta.endsAt - eta.startedAt)))
}

/** The median of past runs, once there are enough of them to mean something. */
export function typical(durations: number[]): number | undefined {
  if (durations.length < 3) return undefined
  const sorted = [...durations].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const WINDOWS: Record<string, { label: string; ms: number }> = {
  five_hour: { label: '5 hours', ms: 5 * HOUR },
  seven_day: { label: 'Week', ms: 7 * DAY },
}
export const limitLabel = (kind: string) => WINDOWS[kind]?.label ?? kind.replace(/_/g, ' ')

/** When a window would run out at the pace so far: null when it lasts, undefined when it is too early to say. */
export function runsOutIn(limit: Limit, now: number): number | null | undefined {
  const window = WINDOWS[limit.kind]
  const resets = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN
  if (!window || Number.isNaN(resets) || resets <= now) return undefined
  if (limit.percentUsed >= 100) return 0
  const elapsed = window.ms - (resets - now)
  if (elapsed < window.ms * 0.03 || limit.percentUsed <= 0) return undefined
  const left = (elapsed / limit.percentUsed) * (100 - limit.percentUsed)
  return left >= resets - now ? null : left
}

export function paceText(limits: Limit[], now: number): { text: string; isShort: boolean } | null {
  const known = limits.map(l => ({ l, left: runsOutIn(l, now) })).filter(x => x.left !== undefined)
  if (!known.length) return null
  const short = known.filter((x): x is { l: Limit; left: number } => typeof x.left === 'number').sort((a, b) => a.left - b.left)[0]
  if (!short) return { text: 'Lasts until the reset at this pace', isShort: false }
  const name = limitLabel(short.l.kind)
  return { text: short.left === 0 ? `${name}: limit reached` : `${name}: runs out in about ${span(short.left)} at this pace`, isShort: true }
}

const ROLES: [RegExp, string, string][] = [
  [/\b(tests?|tester|testing|qa|verify|verifies|verification|validate|validation|check|checks|checker|playtest|smoke|e2e|benchmark)\b/, 'tester', 'Tester'],
  [/\b(reviews?|reviewer|reviewing|audits?|auditor|critique|critic|feedback|inspect|security)\b/, 'reviewer', 'Reviewer'],
  [/\b(sounds?|sfx|audio|music|voices?|songs?|soundtrack)\b/, 'sound', 'Sound engineer'],
  [/\b(art|artist|artwork|assets?|design|designer|graphics?|ui|ux|css|styles?|styling|theme|visuals?|icons?|images?|pictures?|logo|sprites?|textures?|shaders?|meshes|animations?|illustrations?|3d)\b/, 'artist', 'Graphic artist'],
  [/\b(explore|explorer|research|researcher|search|find|finder|fetch|investigate|investigation|analy[sz]e|analysis|compare|survey|scout|guide|gather|look up)\b/, 'scout', 'Researcher'],
  [/\b(plan|plans|planner|planning|architect|architecture|concepts?|strategy|roadmap|spec|specs|specification|outline|brainstorm|ideas?|proposal|balancing)\b/, 'planner', 'Planner'],
  [/\b(docs?|documentation|write-?up|writer|readme|copy|changelog|report|summary|summari[sz]e|story|dialogue|translate|translation|release notes)\b/, 'writer', 'Writer'],
]

/** The first look no agent of this role has yet: 0 is the role's own. */
export function freeLook(role: string, agents: Agent[]): number {
  const taken = agents.filter(a => a.role === role).map(a => a.look ?? 0)
  let look = 0
  while (taken.includes(look)) look++
  return look
}

/** The job an agent does, read from its type first and its task second. */
export function roleOf(type: string, task: string): { role: string; label: string } {
  for (const text of [type, task]) {
    const words = text.toLowerCase().replace(/[_:/-]/g, ' ')
    const hit = ROLES.find(([re]) => re.test(words))
    if (hit) return { role: hit[1], label: hit[2] }
  }
  return { role: 'developer', label: 'Developer' }
}

/** 850, 59K, 5.4M. */
export function compact(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 999_500) return `${n < 9_950 ? (n / 1000).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1000)}K`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

const base = (path: unknown) => String(path ?? '').split(/[\\/]/).pop() ?? ''
const oneLine = (s: unknown, max = 90) => {
  const t = String(s ?? '').trim().replace(/\s+/g, ' ')
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** A few words on what a tool call does. */
export function doingOf(tool: string, input: Record<string, unknown>): string {
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return `Command · ${oneLine(input.description || input.command)}`
    case 'Read':
      return `Reading ${base(input.file_path)}`
    case 'Edit':
    case 'NotebookEdit':
      return `Editing ${base(input.file_path ?? input.notebook_path)}`
    case 'Write':
      return `Writing ${base(input.file_path)}`
    case 'Grep':
    case 'Glob':
      return `Searching for ${oneLine(input.pattern, 40)}`
    case 'WebSearch':
      return `Searching the web · ${oneLine(input.query, 50)}`
    case 'WebFetch':
      return 'Reading a web page'
    case 'Agent':
      return `Briefing an agent · ${oneLine(input.description, 50)}`
    case 'Skill':
      return `Skill · ${oneLine(input.skill, 40)}`
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
      return mcp ? `${mcp[2]!.replace(/_/g, ' ')} · ${mcp[1]!.replace(/_/g, ' ')}` : tool
    }
  }
}

export function setStatus(step: Step, status: Status, now: number): Step {
  if (step.status === status) return step
  if (status === 'active') return { ...step, status, startedAt: step.startedAt ?? now, endedAt: undefined }
  return status === 'done' ? { ...step, status, endedAt: now } : { ...step, status, startedAt: undefined, endedAt: undefined }
}

const STATUS: Record<string, Status> = { pending: 'pending', in_progress: 'active', completed: 'done' }

/** A whole new list; a step already on the old one keeps its times. */
export function replaceSteps(old: Step[], items: { content?: unknown; status?: unknown }[], now: number): Step[] {
  return items.map((item, i) => {
    const title = oneLine(item.content, 200)
    const kept = old.find(s => s.title === title)
    return setStatus(kept ? { ...kept, id: String(i + 1) } : { id: String(i + 1), title, status: 'pending' }, STATUS[String(item.status)] ?? 'pending', now)
  })
}

/** The app's own task list: a whole plan, `advance`, or `done` and `start` by number. */
export function applyPlanCall(steps: Step[], input: { items?: unknown; advance?: unknown; done?: unknown; start?: unknown }, now: number): Step[] {
  let next = Array.isArray(input.items) ? replaceSteps(steps, input.items, now) : steps
  if (input.advance === true) {
    const at = next.findIndex(s => s.status === 'pending')
    next = next.map((s, i) => (s.status === 'active' ? setStatus(s, 'done', now) : i === at ? setStatus(s, 'active', now) : s))
  }
  if (Array.isArray(input.done)) {
    const done = input.done.map(Number)
    next = next.map((s, i) => (done.includes(i + 1) ? setStatus(s, 'done', now) : s))
  }
  if (typeof input.start === 'number') next = next.map((s, i) => (i + 1 === input.start ? setStatus(s, 'active', now) : s))
  return next
}

export const taskStatus = (s: unknown): Status | undefined => STATUS[String(s)]

/** One mark per step and per agent, for the segmented bar and its percentage. */
export function tally(steps: Step[], agents: Agent[], isLeadBusy: boolean) {
  const marks: (Status | 'failed')[] = [
    ...steps.map(s => s.status),
    ...agents.map(a => (a.status === 'working' ? ('active' as const) : a.status)),
  ]
  if (isLeadBusy && !steps.some(s => s.status === 'active')) marks.push('active')
  const rank = { done: 0, failed: 1, active: 2, pending: 3 }
  marks.sort((a, b) => rank[a] - rank[b])
  const count = (s: string) => marks.filter(m => m === s).length
  const done = count('done')
  return { marks, done, working: count('active'), open: count('pending'), failed: count('failed'), percent: marks.length ? Math.round((done / marks.length) * 100) : 0 }
}

const shareOf = (p: Phase) => (p.status === 'done' ? 1 : p.status === 'active' && p.items.length ? p.items.filter(i => i.isDone).length / p.items.length : 0)

export function roadmapStats(map: Roadmap) {
  const total = map.phases.length
  const half = (n: number) => Math.round(n * 2) / 2
  // Work that only waits for a yes has no hours left in it.
  const open = map.phases.filter(p => p.hours && (p.status === 'pending' || p.status === 'active'))
  const low = half(open.reduce((n, p) => n + p.hours![0] * (1 - shareOf(p)), 0))
  const high = half(open.reduce((n, p) => n + p.hours![1] * (1 - shareOf(p)), 0))
  return {
    total,
    done: map.phases.filter(p => p.status === 'done').length,
    percent: total ? Math.round((map.phases.reduce((n, p) => n + shareOf(p), 0) / total) * 100) : 0,
    left: high > 0 ? `${low === high ? high : `${low}–${high}`} h left` : '',
  }
}

/** The roadmap as the model reads it back. */
export const outline = (map: Roadmap) =>
  [
    ...map.phases.map((p, i) => `${i + 1}. [${p.status}] ${p.title}${p.items.map((it, j) => `\n   ${i + 1}.${j + 1} [${it.isDone ? 'done' : 'open'}] ${it.title}`).join('')}`),
    map.goal && `Goal: ${map.goal}`,
  ]
    .filter(Boolean)
    .join('\n')

/** Marks a phase, or one item of it; the phase's last item done finishes the phase. */
export function markPhase(map: Roadmap, phase: number, item: number | undefined, status: Phase['status']): Roadmap {
  return {
    ...map,
    phases: map.phases.map((p, i) => {
      if (i !== phase) return p
      if (item === undefined) return { ...p, status, items: status === 'done' || status === 'waiting' ? p.items.map(it => ({ ...it, isDone: true })) : p.items }
      const items = p.items.map((it, j) => (j === item ? { ...it, isDone: status === 'done' } : it))
      return { ...p, items, status: items.every(it => it.isDone) ? 'done' : 'active' }
    }),
  }
}

/** Swaps a card with its next shown neighbour. */
export function moveCard(order: CardId[], shown: CardId[], id: CardId, by: -1 | 1): CardId[] {
  const other = shown[shown.indexOf(id) + by]
  if (!other) return order
  return order.map(c => (c === id ? other : c === other ? id : c))
}

/** A saved order, with cards it does not know put where they stand by default. */
export function fullOrder(saved: unknown): CardId[] {
  const known = (Array.isArray(saved) ? saved : []).filter((c, i, all): c is CardId => CARDS.includes(c) && all.indexOf(c) === i)
  return known.length === CARDS.length ? known : [...CARDS]
}

/** Width and height from a PNG's first bytes, or null when it is not one. */
export function pngSize(base64: string): { width: number; height: number } | null {
  if (!base64.startsWith('iVBORw0KGgo')) return null
  const head = atob(base64.slice(0, 32))
  const number = (at: number) => [0, 1, 2, 3].reduce((n, i) => n * 256 + head.charCodeAt(at + i), 0)
  return { width: number(16), height: number(20) }
}

const samePath = (path: string) => path.replace(/\\/g, '/').toLowerCase()
/** Both lists as one, newest first, each picture once; what was shown keeps its caption and the later time. */
export function newestFirst(added: Picture[], known: Picture[]): Picture[] {
  const all = new Map<string, Picture>()
  for (const p of [...added, ...known]) {
    const old = all.get(samePath(p.path))
    all.set(samePath(p.path), old ? { path: old.path, caption: old.caption || p.caption, at: Math.max(p.at ?? 0, old.at ?? 0) } : p)
  }
  return [...all.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
}
