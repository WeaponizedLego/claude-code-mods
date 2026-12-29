import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionCost } from 'claude-code'

import type { Agent, CardId, Phase, Picture, Roadmap, Session, Step, Suggestion, View } from '../types'
import { C, GLYPH, ROLE_COLOR, avatar, bell, chevron, dot, endDot, spacer } from './look'
import type { Dot } from './look'
import {
  applyPlanCall, clock, compact, doingOf, etaShare, etaText, freeLook, fullOrder, limitLabel, markPhase, moveCard, outline, paceText,
  newestFirst, pngSize, replaceSteps, roadmapStats, roleOf, setStatus, span, tally, taskStatus, typical, CARDS,
} from './model'

const PANE = 'live-status'
const TITLE = 'Live status'
const TOOL = 'mcp__live-status__'
// Task-list calls and the panel's own say nothing about the work at hand.
const QUIET = /^mcp__live-status__|^mcp__ccd_turn__|^Task(Create|Update|List|Get)$|^TodoWrite$|^ToolSearch$/
const TICK_MS = 5_000
const MAX_PICTURES = 24
// All of a drawing's pictures together may come to 2 MiB.
const MAX_PICTURE_BYTES = 2 * 1024 * 1024
const MAX_DONE_AGENTS = 4

const nowAtom = atom({ plugin: 'live-status', key: 'now' } as const, 0)
const limitsAtom = atom({ plugin: 'live-status', key: 'limits' } as const, [])
const sessionAtom = atom({ plugin: 'live-status', key: 'session' } as const, null)
const tokensAtom = atom({ plugin: 'live-status', key: 'tokens' } as const, { input: 0, output: 0, cached: 0 })
const stepsAtom = atom({ plugin: 'live-status', key: 'steps' } as const, [])
const leadAtom = atom({ plugin: 'live-status', key: 'lead' } as const, { isBusy: false, startedAt: 0, doing: '' })
const agentsAtom = atom({ plugin: 'live-status', key: 'agents' } as const, [])
const roadmapAtom = atom({ plugin: 'live-status', key: 'roadmap' } as const, null)
const suggestionsAtom = atom({ plugin: 'live-status', key: 'suggestions' } as const, [])
const pickedAtom = atom({ plugin: 'live-status', key: 'picked' } as const, [])
const picturesAtom = atom({ plugin: 'live-status', key: 'pictures' } as const, [])
const pictureAtAtom = atom({ plugin: 'live-status', key: 'pictureAt' } as const, 0)
const viewAtom = atom({ plugin: 'live-status', key: 'view' } as const, { order: CARDS, isBellOn: true })
const stepsOpenAtom = atom({ plugin: 'live-status', key: 'isStepsOpen' } as const, false)
const phasesOpenAtom = atom({ plugin: 'live-status', key: 'isPhasesOpen' } as const, false)
const closedAtom = atom({ plugin: 'live-status', key: 'isClosed' } as const, false)
const toldAtom = atom({ plugin: 'live-status', key: 'isRoadmapTold' } as const, false)

const GUIDE = `The user keeps a "Live status" panel open beside the chat. Your task list and subagents show there by themselves. Feed the rest, without mentioning it:
- ${TOOL}estimate: when a step will take over a minute or so, say how many minutes you expect.
- ${TOOL}suggest: an idea outside the request that you or a subagent had. Do not act on it.
- ${TOOL}show_image: a PNG worth seeing, such as a screenshot or a render.
- ${TOOL}roadmap_set and ${TOOL}roadmap_mark: only for a project of several phases that outlasts one task. A phase marked "waiting" needs the user's approval: go on with other phases if you can, but do not mark it done yourself.`

const tick = async ($: EngineInterface) => {
  const now = await $.clock.now()
  await update($, nowAtom, () => now)
  return now
}

const sessionOf = ({ context, cost }: { context: SessionContextUsage; cost?: SessionCost }): Session => ({
  contextTokens: context.tokens ?? null,
  window: context.window,
  percent: context.percent ?? null,
  costUsd: cost?.usd ?? null,
})

// What outlives the session: a project's roadmap and suggestions, by its folder.
const projectKey = async ($: EngineInterface) => `project:${await $.session.root()}`
async function saveProject($: EngineInterface) {
  const [roadmap, suggestions] = await Promise.all([read($, roadmapAtom), read($, suggestionsAtom)])
  await $.store.set(await projectKey($), { roadmap, suggestions } as never)
}

async function setView($: EngineInterface, fn: (view: View) => View) {
  const view = await update($, viewAtom, fn)
  await $.store.set('view', view as never)
}

async function alert($: EngineInterface, text: string) {
  if (!(await read($, viewAtom)).isBellOn) return
  await $.ui.notify(text, { title: TITLE }).catch(() => undefined)
}

async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE, title: TITLE }).catch(() => ({ isPlaced: false }))
}

// Opens the panel unasked, unless the person closed it in this session.
async function keepOpen($: EngineInterface) {
  if (!(await read($, closedAtom))) await openPane($)
}

const runsKey = (type: string) => `runs:${type}`
async function pastRuns($: EngineInterface, type: string): Promise<number[]> {
  const kept: unknown = await $.store.get(runsKey(type)).catch(() => undefined)
  return Array.isArray(kept) ? kept.filter((n): n is number => typeof n === 'number') : []
}

async function endAgent($: EngineInterface, id: string, status: 'done' | 'failed', isTimed = true) {
  const agent = (await read($, agentsAtom)).find(a => a.id === id)
  if (!agent || agent.status !== 'working') return
  const now = await $.clock.now()
  const after = await update($, agentsAtom, list => list.map(a => (a.id === id ? { ...a, status, endedAt: now } : a)))
  if (status === 'done' && isTimed) for (const type of [agent.type, 'any']) await $.store.set(runsKey(type), [...(await pastRuns($, type)), now - agent.startedAt].slice(-20))
  if (!after.some(a => a.status === 'working')) await alert($, after.length === 1 ? `${agent.label} is ${status === 'done' ? 'done' : 'stopped'}: ${agent.task}` : 'All agents have finished.')
}

// An agent whose end no event told of (killed, or lost in a reload).
async function reconcile($: EngineInterface) {
  const working = (await read($, agentsAtom)).filter(a => a.status === 'working')
  if (!working.length) return
  const live = await $.agent.list().catch(() => null)
  if (!live) return
  const now = await $.clock.now()
  for (const a of working) {
    const state = live.find(l => l.id === a.id)?.taskStatus
    // One no longer listed has ended, at a time nobody knows; a new one may not be listed yet.
    if (!state) {
      if (now - a.startedAt > 30_000) await endAgent($, a.id, 'done', false)
    } else if (state === 'completed') await endAgent($, a.id, 'done')
    else if (state === 'failed' || state === 'killed') await endAgent($, a.id, 'failed')
  }
}

async function addPictures($: EngineInterface, found: Picture[]) {
  const pngs = found.filter(p => /\.png$/i.test(p.path))
  if (!pngs.length) return
  const before = (await read($, picturesAtom))[0]
  const after = await update($, picturesAtom, list => newestFirst(pngs, list).slice(0, MAX_PICTURES))
  if (after[0]?.path !== before?.path || after[0]?.at !== before?.at) await update($, pictureAtAtom, () => 0)
}

// Folders of tools and builds, whose pictures are not the project's.
const SKIPPED = /^(\..*|node_modules|bower_components|vendor|venv|__pycache__|site-packages|target|Library|AppData)$/i
const MAX_FOLDERS = 150
/** The newest pictures in the project's folder, three folders deep. */
async function scanPictures($: EngineInterface) {
  const root = (await $.session.root()).replace(/[\\/]$/, '')
  const found: Picture[] = []
  let level = [root]
  let looked = 0
  for (let depth = 0; depth <= 3 && level.length; depth++) {
    const below: string[] = []
    for (const folder of level) {
      if (looked++ >= MAX_FOLDERS) break
      for (const file of await $.fs.list(folder).catch(() => [])) {
        const path = `${folder}/${file.name}`
        if (file.kind === 'dir' && !SKIPPED.test(file.name)) below.push(path)
        else if (file.kind === 'file' && /\.png$/i.test(file.name) && file.size <= MAX_PICTURE_BYTES) found.push({ path, caption: '', at: file.mtimeMs })
      }
    }
    level = below
  }
  await addPictures($, newestFirst(found, []).slice(0, 12))
}

// How long the lead's steps took, for a rough estimate of the next one.
async function timeSteps($: EngineInterface, before: Step[], after: Step[]) {
  const times = after.flatMap(s => (s.status === 'done' && s.startedAt && s.endedAt && s.endedAt - s.startedAt > 2_000 && before.find(b => b.id === s.id)?.status === 'active' ? [s.endedAt - s.startedAt] : []))
  if (times.length) await $.store.set(runsKey('step'), [...(await pastRuns($, 'step')), ...times].slice(-20))
}

type Loaded = { base64: string; width: number; height: number } | { why: string }
// The last picture read, so a redraw each few seconds does not read the disk again.
let loaded: { path: string; version: string; picture: Loaded } | null = null
async function loadPicture($: EngineInterface, path: string): Promise<Loaded> {
  try {
    const stat = await $.fs.stat(path)
    const version = `${stat.size}:${stat.mtimeMs}`
    if (loaded?.path === path && loaded.version === version) return loaded.picture
    let picture: Loaded
    if (stat.size > MAX_PICTURE_BYTES) picture = { why: 'too large to show here (over 2 MB)' }
    else {
      const { base64 } = await $.fs.read(path, { as: 'bytes' })
      const size = pngSize(base64)
      picture = !size ? { why: 'not a PNG picture' } : Math.max(size.width, size.height) > 4096 ? { why: 'too large to show here (over 4096 pixels)' } : { base64, ...size }
    }
    loaded = { path, version, picture }
    return picture
  } catch {
    return { why: 'the file is gone' }
  }
}

async function submit($: EngineInterface, text: string) {
  try {
    await $.prompt.submit({ text, wait: false })
  } catch {
    $.ui.toast('Live status: the message could not be sent')
  }
}

async function approve($: EngineInterface, index: number) {
  const phase = (await read($, roadmapAtom))?.phases[index]
  if (phase?.status !== 'waiting') return
  await update($, roadmapAtom, map => map && markPhase(map, index, undefined, 'done'))
  await saveProject($)
  await submit($, `The user pressed Approve on phase ${index + 1}, "${phase.title}". It is marked done on the roadmap; go on with what comes next.`)
}

async function settle($: EngineInterface, how: 'fill' | 'send' | 'discard') {
  const picked = await read($, pickedAtom)
  const chosen = (await read($, suggestionsAtom)).filter(s => picked.includes(s.id))
  if (!chosen.length) return
  const list = chosen.map(s => `- ${s.text}`).join('\n')
  if (how === 'fill') {
    const { text } = await $.prompt.read().catch(() => ({ text: '' }))
    const put = await $.prompt.fill({ text: `${text ? '\n' : ''}${chosen.length === 1 ? chosen[0]!.text : list}`, mode: 'append' }).catch(() => null)
    // The suggestions stay picked, so nothing is lost.
    if (!put?.isFilled) return void $.ui.toast('Live status: could not reach the prompt box. "Do it now" sends it instead.')
  }
  await update($, suggestionsAtom, all => all.filter(s => !picked.includes(s.id)))
  await update($, pickedAtom, () => [])
  await saveProject($)
  if (how === 'send') await submit($, `The user picked ${chosen.length === 1 ? 'this suggestion' : 'these suggestions'} in the Live status panel and asks you to do ${chosen.length === 1 ? 'it' : 'them'}:\n${list}`)
}

const TOOLS = [
  {
    name: 'estimate',
    description: "Tell the user's Live status panel how many more minutes your current step will take, for you or, when a subagent calls it, for that agent. Call it again when the estimate changes.",
    inputSchema: { type: 'object', properties: { minutes: { type: 'number', exclusiveMinimum: 0, maximum: 1440 } }, required: ['minutes'] },
  },
  {
    name: 'suggest',
    description: "Leave the user a suggestion in the Live status panel: one improvement or idea outside the current request, in one or two sentences. The user picks or discards it there; do not act on it unless asked.",
    inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 400 } }, required: ['text'] },
  },
  {
    name: 'show_image',
    description: "Add a PNG file to the picture gallery in the user's Live status panel (at most 2 MB).",
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Absolute path of a .png file' }, caption: { type: 'string', maxLength: 120 } }, required: ['path'] },
  },
  {
    name: 'roadmap_set',
    description:
      'Set the project roadmap in the Live status panel: the phases of a project that runs over many tasks or sessions. It is kept for this project between sessions and replaces the one before. Not for the steps of a single task.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'What stands at the end, in one line' },
        phases: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              items: { type: 'array', items: { type: 'string' }, description: 'The parts of the phase, a word or three each' },
              hours: { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 2, maxItems: 2, description: 'Your estimate of the hours it takes: [low, high]' },
              status: { type: 'string', enum: ['pending', 'active', 'waiting', 'done'] },
            },
            required: ['title'],
          },
        },
      },
      required: ['goal', 'phases'],
    },
  },
  {
    name: 'roadmap_mark',
    description:
      'Move a phase of the project roadmap, or one item of it. Phases and items count from 1. "waiting" means finished but in need of the user\'s approval, which they give with a button in the panel. Mark a waiting phase done only if the user approved it in the chat.',
    inputSchema: {
      type: 'object',
      properties: {
        phase: { type: 'integer', minimum: 1 },
        item: { type: 'integer', minimum: 1, description: 'Leave out to mark the whole phase' },
        status: { type: 'string', enum: ['pending', 'active', 'waiting', 'done'] },
      },
      required: ['phase', 'status'],
    },
  },
]

const PHASE_STATUS = ['pending', 'active', 'waiting', 'done']

function roadmapFrom(input: Record<string, unknown>): Roadmap | null {
  const phases = (Array.isArray(input.phases) ? input.phases : []).slice(0, 20).flatMap((raw: Record<string, unknown>): Phase[] => {
    const title = String(raw?.title ?? '').trim()
    if (!title) return []
    const status = PHASE_STATUS.includes(String(raw.status)) ? (raw.status as Phase['status']) : 'pending'
    const hours = Array.isArray(raw.hours) && raw.hours.length === 2 && raw.hours.every(n => Number.isFinite(n) && n >= 0) ? ([...raw.hours].sort((a, b) => a - b) as [number, number]) : undefined
    const items = (Array.isArray(raw.items) ? raw.items : []).map(t => ({ title: String(t), isDone: status === 'done' || status === 'waiting' }))
    return [{ title, status, items, ...(hours ? { hours } : {}) }]
  })
  return phases.length ? { goal: String(input.goal ?? '').trim(), phases } : null
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    for (const tool of TOOLS) await $.tool.register({ ...tool, isDeferred: false })
    await $.command.register({
      name: 'live-status',
      description: 'Show the Live status panel (clear roadmap: forget this project\'s roadmap)',
      argumentHint: '[clear roadmap]',
      immediate: true,
    })

    const view = (await $.store.get('view').catch(() => undefined)) as Partial<View> | undefined
    await update($, viewAtom, () => ({ order: fullOrder(view?.order), isBellOn: view?.isBellOn !== false }))
    const kept = (await $.store.get(await projectKey($)).catch(() => undefined)) as { roadmap?: Roadmap | null; suggestions?: Suggestion[] } | undefined
    if (kept) {
      await update($, roadmapAtom, () => kept.roadmap ?? null)
      await update($, suggestionsAtom, () => kept.suggestions ?? [])
    }
    const usage = await $.session.usage().catch(() => null)
    if (usage?.rateLimits.length) await update($, limitsAtom, () => usage.rateLimits)
    if (usage) await update($, sessionAtom, () => sessionOf(usage))
    await tick($)

    let beat = 0
    $.clock.every(TICK_MS, () => {
      void (async () => {
        beat++
        const [lead, agents, pictures] = await Promise.all([read($, leadAtom), read($, agentsAtom), read($, picturesAtom)])
        const isBusy = lead.isBusy || agents.some(a => a.status === 'working')
        // Each redraw sends the picture shown again, so with one it comes less often.
        const every = !isBusy ? 12 : pictures.length ? 3 : 1
        if (beat % every) return
        await reconcile($)
        await tick($)
      })().catch(() => undefined)
    })
    // The desktop app's sessions say they are not interactive, so that is not asked.
    await keepOpen($)
    void scanPictures($).catch(() => undefined)
    return result
  })

  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length) await update($, limitsAtom, () => e.rateLimits)
    await update($, sessionAtom, () => sessionOf(e))
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, stepsAtom, () => [])
      await update($, agentsAtom, () => [])
      await update($, picturesAtom, () => [])
      await update($, toldAtom, () => false)
      await update($, sessionAtom, () => null)
      await update($, tokensAtom, () => ({ input: 0, output: 0, cached: 0 }))
    }
    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!e.tools.includes(`${TOOL}suggest`)) return composed
    return { sections: [...composed.sections, { id: 'live-status:guide', text: GUIDE, scope: 'session' as const }] }
  }).catch(($, e, next) => next(e))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await update($, closedAtom, () => true)
    return next(e)
  })

  // A roadmap from an earlier session is told once, with the first prompt.
  on('prompt.submit', async ($, e, next) => {
    // A narrow window takes a panel only with a person's prompt behind it.
    await keepOpen($)
    const roadmap = await read($, roadmapAtom)
    if (!roadmap || (await read($, toldAtom))) return next(e)
    await update($, toldAtom, () => true)
    return next({ ...e, context: [...(e.context ?? []), `Live status: this project has a roadmap from earlier work. Move it with ${TOOL}roadmap_mark if this request belongs to it.\n${outline(roadmap)}`] })
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    const now = await tick($)
    if (e.agentId) {
      // An agent sent a follow-up works again.
      await update($, agentsAtom, list => list.map(a => (a.id === e.agentId && a.status !== 'working' ? { ...a, status: 'working' as const, startedAt: now, endedAt: undefined, eta: undefined } : a)))
      return next(e)
    }
    await update($, leadAtom, () => ({ isBusy: true, startedAt: now, doing: 'Thinking' }))
    // A finished round makes room for the next.
    const [steps, agents] = await Promise.all([read($, stepsAtom), read($, agentsAtom)])
    if (steps.every(s => s.status === 'done') && !agents.some(a => a.status === 'working')) {
      await update($, stepsAtom, () => [])
      await update($, agentsAtom, () => [])
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) await endAgent($, e.agentId, e.reason === 'answer' ? 'done' : 'failed')
    else {
      const now = await tick($)
      await update($, leadAtom, l => ({ isBusy: false, startedAt: l.startedAt, endedAt: now, doing: '' }))
      const used = e.usage
      if (used) {
        await update($, tokensAtom, t => ({
          input: t.input + used.input_tokens + used.cache_creation_input_tokens,
          output: t.output + used.output_tokens,
          cached: t.cached + used.cache_read_input_tokens,
        }))
      }
      void scanPictures($).catch(() => undefined)
    }
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    const id = spawned.agentId
    if (spawned.deny !== undefined || !id) return spawned
    const now = await tick($)
    const { role, label } = roleOf(e.subagentType, e.description)
    const usual = typical(await pastRuns($, e.subagentType)) ?? typical(await pastRuns($, 'any'))
    const agent: Agent = {
      id,
      type: e.subagentType,
      role,
      label: e.name || label,
      task: e.description,
      doing: 'Starting',
      status: 'working',
      startedAt: now,
      ...(usual ? { eta: { startedAt: now, endsAt: now + usual, source: 'history' as const } } : {}),
    }
    await update($, agentsAtom, list => {
      const others = list.filter(a => a.id !== id)
      return [...others, { ...agent, look: freeLook(role, others) }].slice(-60)
    })
    return spawned
  })

  on('agent.report', async ($, e, next) => {
    await endAgent($, e.agentId, e.status === 'completed' ? 'done' : 'failed')
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const input = e as unknown as Record<string, unknown>
    if (!QUIET.test(tool)) {
      const doing = doingOf(tool, input)
      if (e.agentId) await update($, agentsAtom, list => list.map(a => (a.id === e.agentId ? { ...a, doing } : a)))
      else await update($, leadAtom, l => ({ ...l, doing }))
    }
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError) return ran

    if (tool === 'Read') await addPictures($, [{ path: String(input.file_path ?? ''), caption: '', at: await $.clock.now() }])
    else if (tool === 'SendUserFile' && Array.isArray(input.files)) {
      const at = await $.clock.now()
      await addPictures($, input.files.map(f => ({ path: String(f), caption: String(input.caption ?? ''), at })))
    }
    // The task list on the panel is the lead's.
    if (e.agentId) return ran

    const now = await $.clock.now()
    const stepsBefore = await read($, stepsAtom)
    const before = stepsBefore.find(s => s.status === 'active')?.title
    if (tool === 'mcp__ccd_turn__update_plan') await update($, stepsAtom, s => applyPlanCall(s, input, now))
    else if (tool === 'mcp__ccd_turn__wrap_up') await update($, stepsAtom, s => s.map(x => setStatus(x, 'done', now)))
    else if (tool === 'TodoWrite' && Array.isArray(input.todos)) await update($, stepsAtom, s => replaceSteps(s, input.todos as never[], now))
    else if (tool === 'TaskCreate') {
      const id = (ran.result as { task?: { id?: string } } | undefined)?.task?.id
      if (id) await update($, stepsAtom, s => [...s, { id: String(id), title: String(input.subject ?? ''), status: 'pending' as const }])
    } else if (tool === 'TaskUpdate') {
      const status = taskStatus(input.status)
      await update($, stepsAtom, s =>
        input.status === 'deleted'
          ? s.filter(x => x.id !== String(input.taskId))
          : s.map(x => (x.id !== String(input.taskId) ? x : setStatus({ ...x, title: input.subject ? String(input.subject) : x.title }, status ?? x.status, now))),
      )
    } else return ran
    // An estimate was for the step that has just ended.
    const stepsAfter = await read($, stepsAtom)
    await timeSteps($, stepsBefore, stepsAfter)
    const active = stepsAfter.find(s => s.status === 'active')
    if (active?.title !== before) {
      const usual = active && typical(await pastRuns($, 'step'))
      await update($, leadAtom, l => ({ ...l, eta: usual ? { startedAt: now, endsAt: now + usual, source: 'history' as const } : undefined }))
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__live-status__estimate' }, async ($, e) => {
    const minutes = Number((e as unknown as { minutes?: unknown }).minutes)
    if (!Number.isFinite(minutes) || minutes <= 0) return { deny: 'minutes must be a number above 0.' }
    const now = await tick($)
    const endsAt = now + Math.min(minutes, 1440) * 60_000
    if (e.agentId) await update($, agentsAtom, list => list.map(a => (a.id === e.agentId ? { ...a, eta: { startedAt: a.startedAt, endsAt, source: 'agent' as const } } : a)))
    else {
      const step = (await read($, stepsAtom)).find(s => s.status === 'active')
      await update($, leadAtom, l => ({ ...l, eta: { startedAt: step?.startedAt ?? now, endsAt, source: 'agent' as const } }))
    }
    return { result: 'Shown.' }
  })

  on('tool.call', { tool: 'mcp__live-status__suggest' }, async ($, e) => {
    const text = String((e as unknown as { text?: unknown }).text ?? '').trim().slice(0, 400)
    if (!text) return { deny: 'text is empty.' }
    const agent = e.agentId ? (await read($, agentsAtom)).find(a => a.id === e.agentId) : undefined
    const by = agent ? `${agent.label} · ${agent.task}` : 'Claude · Project lead'
    await update($, suggestionsAtom, list => (list.some(s => s.text === text) ? list : [...list, { id: e.tool_use_id, text, by }].slice(-12)))
    await saveProject($)
    return { result: 'Left for the user in the panel.' }
  })

  on('tool.call', { tool: 'mcp__live-status__show_image' }, async ($, e) => {
    const input = e as unknown as { path?: unknown; caption?: unknown }
    const path = String(input.path ?? '')
    if (!/\.png$/i.test(path)) return { deny: 'The panel shows .png files only.' }
    const picture = await loadPicture($, path)
    if ('why' in picture) return { deny: `Not shown: ${picture.why}.` }
    await addPictures($, [{ path, caption: String(input.caption ?? ''), at: await $.clock.now() }])
    return { result: 'Shown in the gallery.' }
  })

  on('tool.call', { tool: 'mcp__live-status__roadmap_set' }, async ($, e) => {
    const map = roadmapFrom(e as unknown as Record<string, unknown>)
    if (!map) return { deny: 'A roadmap needs at least one phase with a title.' }
    await update($, roadmapAtom, () => map)
    await update($, toldAtom, () => true)
    await saveProject($)
    return { result: `Roadmap shown:\n${outline(map)}` }
  })

  on('tool.call', { tool: 'mcp__live-status__roadmap_mark' }, async ($, e) => {
    const input = e as unknown as { phase?: unknown; item?: unknown; status?: unknown }
    const map = await read($, roadmapAtom)
    if (!map) return { deny: 'There is no roadmap yet. Call roadmap_set first.' }
    const at = Number(input.phase) - 1
    const item = input.item == null ? undefined : Number(input.item) - 1
    const phase = map.phases[at]
    if (!phase || (item !== undefined && !phase.items[item])) return { deny: `No such phase or item. The roadmap:\n${outline(map)}` }
    if (!PHASE_STATUS.includes(String(input.status))) return { deny: `status is one of ${PHASE_STATUS.join(', ')}.` }
    const status = input.status as Phase['status']
    if (item !== undefined && status === 'waiting') return { deny: 'Only a whole phase can wait for approval: leave out item.' }
    const after = await update($, roadmapAtom, m => m && markPhase(m, at, item, status))
    await saveProject($)
    if (status === 'waiting' && phase.status !== 'waiting') await alert($, `Phase ${at + 1} waits for you: ${phase.title}`)
    return { result: after ? outline(after) : 'The roadmap was cleared.' }
  })

  on('command.run', { command: 'live-status' }, async ($, e) => {
    if (e.args.trim() === 'clear roadmap') {
      await update($, roadmapAtom, () => null)
      await saveProject($)
      return { text: 'Roadmap cleared for this project.' }
    }
    await update($, closedAtom, () => false)
    await openPane($)
    return { text: 'Live status is open.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [limits, steps, lead, agents, roadmap, suggestions, picked, pictures, pictureAt, view, isStepsOpen, isPhasesOpen] = await Promise.all([
      read($, limitsAtom), read($, stepsAtom), read($, leadAtom), read($, agentsAtom), read($, roadmapAtom), read($, suggestionsAtom),
      read($, pickedAtom), read($, picturesAtom), read($, pictureAtAtom), read($, viewAtom), read($, stepsOpenAtom), read($, phasesOpenAtom),
    ])
    const [session, tokens] = await Promise.all([read($, sessionAtom), read($, tokensAtom), read($, nowAtom)])
    const now = await $.clock.now()
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const Svg = 'Svg' in table ? table.Svg : null
    const Image = table.Image
    const isTerminal = e.surface === 'terminal'
    const columns = e.props.bodyColumns

    const sums = tally(steps, agents, lead.isBusy)
    const active = steps.find(s => s.status === 'active')
    const waiting = roadmap?.phases.findIndex(p => p.status === 'waiting') ?? -1

    // The small form of a minimized pane: one glance, nothing to press.
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" key="glance">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text bold color={C.text}>{sums.marks.length ? `${sums.working} at work · ${sums.done} done` : 'Nobody at work'}</Text>
            {sums.marks.length > 0 && <Text bold color={C.green}>{`${sums.percent}%`}</Text>}
          </Box>
          {active && <Text color={C.muted} wrap="truncate">{[active.title, etaText(lead.eta, now)].filter(Boolean).join(' · ')}</Text>}
          {waiting >= 0 && <Text color={C.yellow}>{`Phase ${waiting + 1} waits for you`}</Text>}
        </Box>
      )
    }

    // Only the desktop app draws a picture inside a button.
    const isDesktop = e.surface === 'desktop'
    const isNarrow = columns < 44

    const mark = (kind: Dot) =>
      Svg ? <Box flexShrink={0}><Svg source={dot(kind)} alt={kind} width={20} height={20} /></Box> : <Text color={GLYPH[kind][1]}>{GLYPH[kind][0]}</Text>
    // A bare fill has square corners; a round border of the same colour rounds them.
    const bar = (color: string, size: { width?: string; flexGrow?: number }) =>
      isTerminal
        ? <Box {...size} height={1} backgroundColor={color} />
        : <Box {...size} height={0.3} borderStyle="round" borderColor={color} backgroundColor={color} padding={0} />
    const share = (percent: number) => `${Math.min(100, Math.max(0, Math.round(percent)))}%`
    const meter = (percent: number, color: string, hasEnd = false) =>
      isTerminal ? (
        <Box width="100%" height={1} backgroundColor={C.track}>{bar(color, { width: share(percent) })}</Box>
      ) : (
        <Box width="100%" height={0.5} alignItems="center">
          {bar(C.track, { width: '100%' })}
          <Box position="absolute" left={0} top={0} width={share(percent)} height={0.5} alignItems="center">
            {percent > 0 && bar(color, { width: '100%' })}
            {hasEnd && Svg && <Box position="absolute" right={-0.6} top={0} height={0.5} alignItems="center"><Svg source={endDot} alt="now" width={10} height={10} /></Box>}
          </Box>
        </Box>
      )
    const segments = (colors: string[]) => (
      <Box flexDirection="row" gap={colors.length > 24 ? 0 : isTerminal ? 1 : 0.5} width="100%">
        {colors.map(color => bar(color, { flexGrow: 1 }))}
      </Box>
    )
    const pill = (text: string, color: string, back: string) => (
      <Box {...(isTerminal ? {} : { borderStyle: 'round', borderColor: back })} backgroundColor={back} paddingX={1} paddingY={0} flexShrink={0}><Text size="caption" weight="semibold" color={color}>{text}</Text></Box>
    )
    const icon = (key: string, label: string, glyph: string, source: string, size: [number, number], onPress: () => unknown) =>
      isDesktop && Svg
        ? <Button key={key} label={label} plain onPress={async () => { await onPress() }}><Svg source={source} alt={label} width={size[0]} height={size[1]} /></Button>
        : <Button key={key} label={glyph} plain dimColor onPress={async () => { await onPress() }} />

    // A timeline: each entry knows whether the line goes on above and below it.
    type Entry = (isFirst: boolean, isLast: boolean) => JSX.Element
    const line = (isDrawn: boolean) => <Box width={0.25} flexGrow={1} {...(isDrawn ? { backgroundColor: C.track } : {})} />
    const timeline = (entries: Entry[]) => (
      <Box flexDirection="column">{entries.map((entry, i) => entry(i === 0, i === entries.length - 1))}</Box>
    )
    const entry = (kind: Dot, body: JSX.Element, right: JSX.Element | false = false): Entry => (isFirst, isLast) => (
      <Box flexDirection="row" gap={1}>
        {Svg
          ? <Box flexDirection="column" alignItems="center" flexShrink={0}>{line(!isFirst)}{mark(kind)}{line(!isLast)}</Box>
          : mark(kind)}
        <Box flexDirection="column" justifyContent="center" flexGrow={1} flexShrink={1} minWidth={0} paddingY={isTerminal ? 0 : 0.6}>{body}</Box>
        {right && <Box flexDirection="column" justifyContent="center" flexShrink={0}>{right}</Box>}
      </Box>
    )
    const row = (kind: Dot, title: string, right: string) =>
      entry(kind, <Text color={C.muted} {...(isTerminal ? { wrap: 'truncate' as const } : { maxLines: 2 })}>{title}</Text>, right !== '' && <Text color={C.muted} size="caption" tabular>{right}</Text>)
    const fold = (text: string, key: string, isOpen: boolean, onPress: () => unknown) =>
      entry('done', <Text color={C.muted}>{text}</Text>, (
        <Button key={key} label={isOpen ? 'show less' : 'show all ›'} plain onPress={async () => { await onPress() }}>
          {isDesktop ? <Box><Text color={C.muted} size="caption">{isOpen ? 'show less' : 'show all ›'}</Text></Box> : undefined}
        </Button>
      ))

    const shown = view.order.filter(id => {
      if (id === 'approval') return waiting >= 0
      if (id === 'suggestions') return suggestions.length > 0
      if (id === 'pictures') return pictures.length > 0
      return id === 'roadmap' ? roadmap !== null : true
    })
    const arrows = (id: CardId) => {
      const at = shown.indexOf(id)
      const move = (by: -1 | 1) => () => setView($, v => ({ ...v, order: moveCard(v.order, shown, id, by) }))
      return (
        <Box flexDirection={isDesktop ? 'column' : 'row'} flexShrink={0} gap={isDesktop ? 0.2 : 0}>
          {at > 0 && icon(`${id}-up`, 'Move up', '↑', chevron('up', 12), [12, 12], move(-1))}
          {at < shown.length - 1 && icon(`${id}-down`, 'Move down', '↓', chevron('down', 12), [12, 12], move(1))}
        </Box>
      )
    }
    const head = (id: CardId, title: string, note: string, right: JSX.Element | false = false) => (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexShrink={0}><Text weight="semibold" color={C.text}>{title}</Text></Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}><Text color={C.muted} size="caption" wrap="truncate">{note}</Text></Box>
        {right && <Box flexShrink={0}>{right}</Box>}
        {arrows(id)}
      </Box>
    )
    const card = (id: CardId, body: JSX.Element[], back = C.card, edge = C.card) => (
      <Box key={`card-${id}`} flexDirection="column" gap={isTerminal ? 0 : 0.7} borderStyle="round" borderColor={edge} backgroundColor={back} paddingX={isTerminal ? 1 : 1.4} paddingY={isTerminal ? 0 : 1}>
        {body}
      </Box>
    )

    const person = (who: { role: string; look?: number; name: string; time: string; line: string; note: string; state: string; stateColor: string; share?: number; isWorking: boolean }, key: string): Entry => (isFirst, isLast) => {
      const color = ROLE_COLOR[who.role] ?? C.orange
      const [width, height] = isNarrow ? [64, 44] : [82, 56]
      // The line runs into the picture where the circles have it: 10 pixels in.
      const link = (isDrawn: boolean) => <Box flexDirection="row" flexGrow={1} minHeight={0.25}><Box flexShrink={0}>{Svg && <Svg source={spacer} alt=" " width={9} height={1} />}</Box><Box width={0.25} {...(isDrawn ? { backgroundColor: C.track } : {})} /></Box>
      return (
        <Box key={key} flexDirection="row" gap={1}>
          {Svg
            ? <Box flexDirection="column" flexShrink={0}>{link(!isFirst)}<Svg source={avatar(who.role, who.isWorking, who.look)} alt={who.name} width={width} height={height} />{link(!isLast)}</Box>
            : mark(who.isWorking ? 'active' : who.state === 'done' ? 'done' : 'failed')}
          <Box flexDirection="column" justifyContent="center" flexGrow={1} flexShrink={1} minWidth={0} paddingY={isTerminal ? 0 : 0.4}>
            <Box flexDirection="row" gap={1} alignItems="center">
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text weight="semibold" color={color} wrap="truncate">{who.name}</Text></Box>
              <Box flexShrink={0}><Text color={C.muted} size="caption" tabular>{who.time}</Text></Box>
            </Box>
            <Text color={C.text} {...(isNarrow && !isTerminal ? { maxLines: 2 } : { wrap: 'truncate' as const })}>{who.line}</Text>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Box flexShrink={0}><Text size="caption" weight="semibold" color={who.stateColor}>{who.state}</Text></Box>
              <Box flexShrink={1} minWidth={0}><Text size="caption" color={C.muted} wrap="truncate">{who.note}</Text></Box>
            </Box>
            {who.share !== undefined && meter(who.share * 100, who.state === 'stopped' ? C.red : who.isWorking ? color : C.green)}
          </Box>
        </Box>
      )
    }

    const draw: Record<CardId, () => JSX.Element> = {
      limits: () => {
        const pace = paceText(limits, now)
        const isInUse = sums.working > 0
        const level = (percent: number) => (percent >= 90 ? C.red : percent >= 70 ? C.yellow : C.green)
        const gauge = (label: string, note: string, percent: number, hasEnd = false) => (
          <Box flexDirection="column" gap={isTerminal ? 0 : 0.25}>
            <Box flexDirection="row" gap={1} alignItems="center">
              <Box flexShrink={0}><Text weight="semibold" color={C.text}>{label}</Text></Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text color={C.muted} size="caption" wrap="truncate">{note}</Text></Box>
              <Box flexShrink={0}><Text weight="semibold" color={level(percent)} tabular>{`${Math.round(percent)}%`}</Text></Box>
            </Box>
            {meter(percent, level(percent), hasEnd)}
          </Box>
        )
        const fact = (label: string, note: string, value: string) => (
          <Box flexDirection="row" gap={1} alignItems="center">
            <Box flexShrink={0}><Text weight="semibold" color={C.text}>{label}</Text></Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text color={C.muted} size="caption" wrap="truncate">{note}</Text></Box>
            <Box flexShrink={0}><Text weight="semibold" color={C.text} tabular>{value}</Text></Box>
          </Box>
        )
        return card('limits', [
          head('limits', 'Usage', '', isInUse && pill('● in use', C.blue, C.blueCard)),
          ...(limits.length ? [] : [<Text color={C.muted} size="caption">Shown after Claude's next reply, on a plan that has limits.</Text>]),
          ...limits.map(l => {
            const resets = l.resetsAt ? Date.parse(l.resetsAt) - now : NaN
            return gauge(limitLabel(l.kind), resets > 0 ? `resets in ${span(resets)}` : '', l.percentUsed, true)
          }),
          ...(pace ? [<Text size="caption" color={pace.isShort ? C.yellow : C.green}>{pace.text}</Text>] : []),
          ...(session?.percent != null
            ? [gauge('Context', session.contextTokens != null ? `${compact(session.contextTokens)} of ${compact(session.window)}` : '', session.percent)]
            : []),
          ...(session?.costUsd != null ? [fact('Cost', 'this session, estimated', `$${session.costUsd.toFixed(2)}`)] : []),
          ...(tokens.input + tokens.output > 0
            ? [fact('Tokens', `${compact(tokens.input)} in · ${compact(tokens.cached)} cached`, `${compact(tokens.output)} out`)]
            : []),
        ])
      },

      approval: () => {
        const phase = roadmap!.phases[waiting]!
        return card('approval', [
          <Box flexDirection="row" gap={1} alignItems="center">
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold" color={C.yellow}>{`Phase ${waiting + 1} waits for you`}</Text>
              <Text color={C.muted} wrap="truncate">{phase.title}</Text>
            </Box>
            {isDesktop
              ? <Box flexShrink={0}><Button key={`approve-${waiting}`} label="Approve" plain onPress={() => approve($, waiting)}><Box borderStyle="round" borderColor={C.yellow} backgroundColor={C.yellow} paddingX={1.6} paddingY={0.5}><Text weight="semibold" color={C.ink} wrap="truncate">Approve</Text></Box></Button></Box>
              : <Button key={`approve-${waiting}`} label="Approve" variant="primary" onPress={() => approve($, waiting)} />}
            {arrows('approval')}
          </Box>,
        ], C.waitCard, C.yellow)
      },

      agents: () => {
        const color = { done: C.green, active: C.orange, failed: C.red, pending: C.track }
        const note = [sums.working && `${sums.working} at work`, sums.done && `${sums.done} done`, sums.open && `${sums.open} open`, sums.failed && `${sums.failed} stopped`].filter(Boolean).join(' · ')
        const doneSteps = steps.filter(s => s.status === 'done')
        const isFolded = doneSteps.length > 2 && !isStepsOpen
        const finished = agents.filter(a => a.status !== 'working').sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
        const drawn = [...agents.filter(a => a.status === 'working').slice(0, 12), ...finished.slice(0, MAX_DONE_AGENTS)]
        const hidden = agents.length - drawn.length
        const leadStart = active?.startedAt ?? lead.startedAt
        const entries: Entry[] = [
          ...(doneSteps.length > 2 ? [fold(`${doneSteps.length} steps done`, 'steps-toggle', isStepsOpen, () => update($, stepsOpenAtom, v => !v))] : []),
          ...(isFolded ? [] : doneSteps.map(s => row('done', s.title, s.startedAt && s.endedAt ? clock(s.endedAt - s.startedAt) : ''))),
          ...(lead.isBusy || active
            ? [
                person({
                  role: 'lead',
                  name: isNarrow && !isTerminal ? 'Project lead' : 'Claude · Project lead',
                  time: lead.isBusy ? clock(now - leadStart) : '',
                  line: active?.title ?? (steps.length ? 'Finishing up' : 'Working on your request'),
                  note: lead.isBusy ? lead.doing : '',
                  state: lead.isBusy ? etaText(lead.eta, now) || 'working' : 'paused',
                  stateColor: C.muted,
                  share: lead.isBusy ? etaShare(lead.eta, now) : undefined,
                  isWorking: lead.isBusy,
                }, 'lead'),
              ]
            : []),
          ...drawn.map(a => {
            const isWorking = a.status === 'working'
            return person({
              role: a.role,
              look: a.look,
              name: a.label,
              time: clock((a.endedAt ?? now) - a.startedAt),
              line: isWorking ? a.doing : a.task,
              note: isWorking ? a.task : '',
              state: isWorking ? etaText(a.eta, now) || 'working' : a.status === 'done' ? 'done' : 'stopped',
              stateColor: isWorking ? C.muted : a.status === 'done' ? C.green : C.red,
              share: isWorking ? etaShare(a.eta, now) : 1,
              isWorking,
            }, `agent-${a.id}`)
          }),
          ...steps.filter(s => s.status === 'pending').map(s => row('pending', s.title, '')),
        ]
        return card('agents', [
          head('agents', 'Agents', note || 'nobody at work', (
            <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
              {sums.marks.length > 0 && <Text weight="semibold" color={C.green} tabular>{`${sums.percent}%`}</Text>}
              {icon('bell', view.isBellOn ? 'Alerts are on' : 'Alerts are off', view.isBellOn ? '🔔' : '🔕', bell(view.isBellOn), [18, 18], () => setView($, v => ({ ...v, isBellOn: !v.isBellOn })))}
            </Box>
          )),
          ...(sums.marks.length ? [segments(sums.marks.map(m => color[m]))] : []),
          ...(entries.length ? [timeline(entries)] : []),
          ...(hidden > 0 ? [<Text color={C.muted} size="caption">{`and ${hidden} more`}</Text>] : []),
        ])
      },

      suggestions: () =>
        card('suggestions', [
          head('suggestions', "The agents' suggestions", ''),
          ...suggestions.map(s => {
            const isPicked = picked.includes(s.id)
            const pick = () => update($, pickedAtom, list => (list.includes(s.id) ? list.filter(x => x !== s.id) : [...list, s.id]))
            const body = (
              <Box flexDirection="row" gap={1} alignItems="flex-start">
                {mark(isPicked ? 'picked' : 'pending')}
                <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text color={C.text} wrap="wrap">{s.text}</Text>
                  <Text color={C.muted} size="caption" wrap="truncate">{s.by}</Text>
                </Box>
                {!isDesktop && <Button key={`pick-${s.id}`} label={isPicked ? 'Unpick' : 'Pick'} plain onPress={pick} />}
              </Box>
            )
            return isDesktop ? <Button key={`pick-${s.id}`} label={`${isPicked ? 'Unpick' : 'Pick'}: ${s.text}`} plain onPress={pick}>{body}</Button> : body
          }),
          ...(suggestions.some(s => picked.includes(s.id))
            ? [
                <Box flexDirection="row" flexWrap="wrap" gap={1}>
                  <Button key="suggestions-fill" label="Add to prompt" variant="primary" onPress={() => settle($, 'fill')} />
                  <Button key="suggestions-do" label="Do it now" onPress={() => settle($, 'send')} />
                  <Button key="suggestions-discard" label="Discard" onPress={() => settle($, 'discard')} />
                </Box>,
              ]
            : []),
        ]),

      pictures: () => pictureCard!,

      roadmap: () => {
        const map = roadmap!
        const stats = roadmapStats(map)
        const color = { done: C.green, waiting: C.yellow, active: C.orange, pending: C.track }
        const isFolded = stats.done > 2 && !isPhasesOpen
        return card('roadmap', [
          head('roadmap', 'Roadmap', [`${stats.done} of ${stats.total}`, stats.left].filter(Boolean).join(' · '), <Text weight="semibold" color={C.green} tabular>{`${stats.percent}%`}</Text>),
          segments(map.phases.map(p => color[p.status])),
          timeline([
            ...(stats.done > 2 ? [fold(`${stats.done} phases done`, 'phases-toggle', isPhasesOpen, () => update($, phasesOpenAtom, v => !v))] : []),
            ...map.phases.flatMap((p, i): Entry[] => {
              if (p.status === 'done') return isFolded ? [] : [row('done', `Phase ${i + 1}: ${p.title}`, '')]
              const open = p.items.filter(it => !it.isDone)
              const right =
                p.status === 'waiting' ? pill('waiting', C.yellow, C.waitCard)
                : p.status === 'active' ? pill(p.items.length ? `${p.items.length - open.length} of ${p.items.length}` : 'under way', C.orange, C.orangeCard)
                : <Text color={C.muted} size="caption">{p.hours ? `${p.hours[0] === p.hours[1] ? '' : `${p.hours[0]}–`}${p.hours[1]} h` : ''}</Text>
              return [
                entry(p.status, (
                  <Box flexDirection="column" minWidth={0}>
                    <Text weight="semibold" color={C.text} {...(isTerminal ? { wrap: 'truncate' as const } : { maxLines: 2 })}>{`Phase ${i + 1}: ${p.title}`}</Text>
                    {p.status === 'active' && open[0] && <Text color={C.orange}>{`● ${open[0].title}`}</Text>}
                    {p.status === 'active' && open.length > 1 && <Text color={C.muted} size="caption" wrap="wrap">{open.slice(1).map(it => it.title).join(' · ')}</Text>}
                  </Box>
                ), right),
              ]
            }),
            ...(map.goal ? [entry('goal', <Text color={C.muted} wrap="wrap">{map.goal}</Text>)] : []),
          ]),
        ])
      },
    }

    // Read ahead of the cards, which are drawn without waiting.
    let pictureCard: JSX.Element | undefined
    if (pictures.length) {
      const at = Math.min(pictureAt, pictures.length - 1)
      const picture = pictures[at]!
      const file = await loadPicture($, picture.path)
      const name = picture.caption || (picture.path.split(/[\\/]/).pop() ?? '')
      const wide = Math.max(10, Math.min(255, isDesktop ? Math.floor(columns) : columns - 4))
      const turn = (by: number) => () => update($, pictureAtAtom, () => (at + by + pictures.length) % pictures.length)
      const count = `${at + 1} / ${pictures.length}`
      if (isDesktop && !('why' in file)) {
        // The controls lie on the picture. A cell here is about 0.4 as wide as it is tall.
        const rows = Math.max(3, Math.min(40, Math.round((wide * 0.4 * file.height) / file.width)))
        const over = (place: object, body: JSX.Element) => <Box position="absolute" {...place}><Box borderStyle="round" borderColor={C.shade} backgroundColor={C.shade} paddingX={0.8} paddingY={0.2} alignItems="center">{body}</Box></Box>
        pictureCard = (
          <Box key="card-pictures" flexDirection="column" gap={0.5}>
            <Box borderStyle="round" borderColor={C.edge} backgroundColor={C.card} padding={0} overflow="hidden" justifyContent="center">
              <Image key="picture" source={{ png: file.base64 }} columns={wide} rows={rows} alt={name} />
              {shown.length > 1 && over({ top: 0.4, right: 0.6 }, arrows('pictures'))}
              {pictures.length > 1 && over({ bottom: 0.4, right: 0.6 }, (
                <Box flexDirection="row" gap={0.8} alignItems="center">
                  {icon('picture-back', 'Newer picture', '‹', chevron('left', 14, C.text), [14, 14], turn(-1))}
                  <Text color={C.text} size="caption" tabular>{count}</Text>
                  {icon('picture-next', 'Older picture', '›', chevron('right', 14, C.text), [14, 14], turn(1))}
                </Box>
              ))}
            </Box>
            <Text color={C.muted} size="caption" wrap="truncate">{name}</Text>
          </Box>
        )
      } else {
        pictureCard = card('pictures', [
          'why' in file
            ? <Text color={C.muted}>{`${name}: ${file.why}`}</Text>
            : <Image key="picture" source={{ png: file.base64 }} columns={wide} rows={Math.max(3, Math.min(40, Math.round((wide * file.height) / file.width / 2)))} alt={name} />,
          <Box flexDirection="row" gap={1} alignItems="center">
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text color={C.muted} size="caption" wrap="truncate">{name}</Text></Box>
            {pictures.length > 1 && icon('picture-back', 'Newer picture', '‹', chevron('left', 14), [14, 14], turn(-1))}
            <Text color={C.muted} size="caption" tabular>{count}</Text>
            {pictures.length > 1 && icon('picture-next', 'Older picture', '›', chevron('right', 14), [14, 14], turn(1))}
            {arrows('pictures')}
          </Box>,
        ])
      }
    }

    return (
      <Box key="live-status" flexDirection="column" gap={isTerminal ? 0 : 1}>
        {shown.map(id => draw[id]())}
      </Box>
    )
  })
}
