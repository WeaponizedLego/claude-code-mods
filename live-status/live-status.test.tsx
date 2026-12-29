import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { applyPlanCall, compact, etaText, fullOrder, markPhase, moveCard, newestFirst, paceText, roadmapStats, roleOf, tally, typical, CARDS } from './hooks/model'
import { avatar } from './hooks/look'
import type { Roadmap } from './types'

const NOW = Date.parse('2026-12-28T12:00:00Z')
const HOUR = 3_600_000
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const pane = (placement: 'dock' | 'widget' = 'dock') => ({
  plugin: 'live-status',
  component: 'Pane' as const,
  requestId: 'live-status',
  props: { title: 'Live status', isFocused: false, bodyColumns: 52, placement, scroll: { offset: 0, bodyRows: 60 }, view: {} },
})

// Stands for the engine beneath the mod, and keeps what the mod asked of it.
function engine(on: On, stored: Record<string, unknown> = {}, folders: Record<string, object[]> = {}, hasPromptBox = true) {
  const store = new Map(Object.entries(stored))
  const sent: string[] = []
  const alerts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  const own = (name: string, fn: (e: never) => unknown) => on(name as never, ((_: unknown, e: never) => ({ value: fn(e) })) as never)
  own('store.get', (e: { key: string }) => store.get(e.key))
  own('store.set', (e: { key: string; value: unknown }) => void store.set(e.key, e.value))
  own('command.register', () => ({ command: 'live-status' }))
  own('tool.register', () => ({ tool: 'x' }))
  own('session.root', () => 'C:/work/game')
  own('session.usage', () => ({
    startedAt: NOW,
    context: { window: 200_000, tokens: 54_000, percent: 27 },
    cost: { usd: 4.294 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 24, resetsAt: new Date(NOW + 3.2 * HOUR).toISOString() },
      { kind: 'seven_day', percentUsed: 31, resetsAt: new Date(NOW + 98 * HOUR).toISOString() },
    ],
  }))
  const running: string[] = []
  own('agent.list', () => running.map(id => ({ id, taskStatus: 'running' })))
  const opened: string[] = []
  own('ui.open', (e: { id: string }) => (opened.push(e.id), { isPlaced: true }))
  on('ui.close', () => ({ value: undefined }) as never)
  own('ui.toast', () => undefined)
  own('ui.notify', (e: { text: string }) => (alerts.push(e.text), { isSent: true, channel: 'client' }))
  own('fs.stat', () => ({ kind: 'file', size: 70, mtimeMs: 1 }))
  own('fs.read', () => ({ base64: PIXEL }))
  own('fs.list', (e: { path: string }) => folders[e.path.replace(/\\/g, '/')] ?? [])
  const filled: string[] = []
  own('prompt.read', () => ({ text: '', cursor: 0 }))
  on('prompt.fill', (_, e) => (hasPromptBox ? (filled.push(e.text), { isFilled: true }) : { isFilled: false }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => (sent.push(e.text), { text: e.text, context: e.context }))
  on('agent.spawn', (_, e) => (running.push(`agent-${e.description}`), { model: 'm', agentId: `agent-${e.description}` }))
  on('tool.call', () => ({ result: {} }) as never)
  return { store, sent, alerts, clock, running, opened, filled }
}

type Dollar = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]
const start = ($: Dollar) => $.session.start({ cwd: 'C:/work/game', surface: 'desktop', isInteractive: true })
const call = ($: Dollar, tool: string, input: object = {}) => $.tool.call({ tool, ...input } as never)
const own = ($: Dollar, tool: string, input: object = {}) => call($, `mcp__live-status__${tool}`, input)
const spawn = ($: Dollar, description: string, subagentType = 'general-purpose') =>
  $.agent.spawn({ prompt: 'p', description, subagentType } as never)

const MAP = {
  goal: 'A playable demo',
  phases: [
    { title: 'Engine', status: 'done' },
    { title: 'World', status: 'done' },
    { title: 'Sound and menus', status: 'waiting', items: ['Menus'], hours: [3, 5] },
    { title: 'Horse', status: 'active', items: ['Model', 'Gaits'], hours: [2, 4] },
    { title: 'Release', hours: [2, 3] },
  ],
}

test('the panel shows limits, the lead, its steps and the agents, on every surface', async ($, on) => {
  engine(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 't1' } as never)
  await call($, 'mcp__ccd_turn__update_plan', { items: [{ content: 'Build walls', status: 'completed' }, { content: 'Light the hall', status: 'in_progress' }, { content: 'Take photos', status: 'pending' }] })
  await own($, 'estimate', { minutes: 5 })
  await call($, 'Bash', { command: 'make', description: 'Build the lights' })
  await spawn($, 'Check the stairs', 'test-user:tester')

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...pane(), surface })
    for (const text of ['5 hours', 'Lasts until the reset at this pace', 'Light the hall', '≈ 5 min left', 'Command · Build the lights', 'Tester', 'Take photos', '2 at work · 1 done · 1 open', '25%'])
      expect(await ui.find({ type: 'Text', text })).toBeDefined()
    await ui.unmount()
  }
})

test('an agent that ends is marked done and its time kept; three runs make an estimate', async ($, on) => {
  const { store, alerts, clock } = engine(on, { 'runs:Explore': [60_000, 80_000] })
  await start($)
  await spawn($, 'one', 'Explore')
  await clock.advance(70_000)
  await $.turn.complete({ answer: 'x', durationMs: 1, isAborted: false, turnId: 'a', agentId: 'agent-one', reason: 'answer' } as never)
  expect((store.get('runs:Explore') as number[]).length).toBe(3)
  expect(alerts.length).toBe(1)

  await spawn($, 'two', 'Explore')
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^≈ .* left$/ })).toBeDefined()
  await ui.unmount()
})

test('approving a waiting phase marks it done, saves it and tells Claude', async ($, on) => {
  const { store, sent } = engine(on)
  await start($)
  await own($, 'roadmap_set', MAP)
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Phase 3 waits for you' })).toBeDefined()
  await ui.press({ key: 'approve-2' })
  expect(await ui.find({ type: 'Text', text: 'Phase 3 waits for you' })).toBeUndefined()
  expect(sent[0]).toContain('pressed Approve on phase 3')
  expect((store.get('project:C:/work/game') as { roadmap: Roadmap }).roadmap.phases[2]!.status).toBe('done')
  await ui.unmount()
})

test('a picked suggestion is discarded, or sent to Claude', async ($, on) => {
  const { sent } = engine(on)
  await start($)
  await own($, 'suggest', { text: 'Add torches', tool_use_id: 's1' })
  await own($, 'suggest', { text: 'Grow ivy', tool_use_id: 's2' })
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'suggestions-do' })).toBeUndefined()
  await ui.press({ key: 'pick-s1' })
  await ui.press({ key: 'suggestions-discard' })
  expect(sent.length).toBe(0)
  await ui.press({ key: 'pick-s2' })
  await ui.press({ key: 'suggestions-do' })
  expect(sent[0]).toContain('- Grow ivy')
  expect(sent[0]).not.toContain('torches')
  await ui.unmount()
})

test('a picked suggestion goes into the prompt box, and stays when there is none', async ($, on) => {
  const { sent, filled } = engine(on)
  await start($)
  await own($, 'suggest', { text: 'Add torches', tool_use_id: 's1' })
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  await ui.press({ key: 'pick-s1' })
  await ui.press({ key: 'suggestions-fill' })
  expect(filled).toEqual(['Add torches'])
  expect(sent.length).toBe(0)
  expect(await ui.find({ type: 'Text', text: 'Add torches' })).toBeUndefined()
  await ui.unmount()
})

test('a suggestion the prompt box did not take is not lost', async ($, on) => {
  engine(on, {}, {}, false)
  await start($)
  await own($, 'suggest', { text: 'Add torches', tool_use_id: 's1' })
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  await ui.press({ key: 'pick-s1' })
  await ui.press({ key: 'suggestions-fill' })
  expect(await ui.find({ type: 'Text', text: 'Add torches' })).toBeDefined()
  await ui.unmount()
})

test("the project's newest picture shows by itself, and tool folders are left out", async ($, on) => {
  const file = (name: string, mtimeMs: number) => ({ name, kind: 'file', size: 70, mtimeMs, isLink: false })
  const dir = (name: string) => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })
  const { clock } = engine(on, {}, {
    'C:/work/game': [file('old.png', 1), dir('shots'), dir('node_modules')],
    'C:/work/game/shots': [file('new.png', 5), file('notes.txt', 9)],
    'C:/work/game/node_modules': [file('logo.png', 99)],
  })
  await start($)
  await clock.advance(1)
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect((await ui.find({ type: 'Image' }))?.props.alt).toBe('new.png')
  expect(await ui.find({ type: 'Text', text: '1 / 2' })).toBeDefined()
  await ui.unmount()
})

test('agents of one role look different', async ($, on) => {
  engine(on)
  await start($)
  for (const task of ['Build the menu', 'Build the map', 'Build the shop']) await spawn($, task)
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  const looks = (await ui.findAll({ type: 'Svg' })).filter(s => s.props.alt === 'Developer').map(s => s.props.source)
  expect(looks.length).toBe(3)
  expect(new Set(looks).size).toBe(3)
  await ui.unmount()
})

test('three steps make an estimate for the next', async ($, on) => {
  const { clock } = engine(on, { 'runs:step': [60_000, 60_000] })
  await start($)
  await $.turn.start({ text: 'go', turnId: 't1' } as never)
  await call($, 'mcp__ccd_turn__update_plan', { items: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'pending' }] })
  await clock.advance(60_000)
  await call($, 'mcp__ccd_turn__update_plan', { advance: true })
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '≈ 60 s left' })).toBeDefined()
  await ui.unmount()
})

test('a picture Claude opens joins the gallery, and the arrows turn it', async ($, on) => {
  engine(on)
  await start($)
  await call($, 'Read', { file_path: 'C:/work/game/castle.png' })
  await call($, 'Read', { file_path: 'C:/work/game/notes.md' })
  await own($, 'show_image', { path: 'C:/work/game/mill.png', caption: 'The mill' })
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect((await ui.find({ type: 'Image' }))?.props.alt).toBe('The mill')
  expect(await ui.find({ type: 'Text', text: '1 / 2' })).toBeDefined()
  await ui.press({ key: 'picture-next' })
  expect((await ui.find({ type: 'Image' }))?.props.alt).toBe('castle.png')
  await ui.unmount()
})

test('a kept roadmap comes back in a new session and is told once', async ($, on) => {
  const roadmap = { goal: 'Ship', phases: [{ title: 'Polish', items: [], status: 'active' }] }
  engine(on, { 'project:C:/work/game': { roadmap, suggestions: [] } })
  await start($)
  const first = await $.prompt.submit({ text: 'hi' } as never)
  const second = await $.prompt.submit({ text: 'again' } as never)
  expect(String((first as { context?: string[] }).context)).toContain('[active] Polish')
  expect((second as { context?: string[] }).context).toBeUndefined()
})

test('the arrows move a card and the order is kept; the widget is a glance', async ($, on) => {
  const { store } = engine(on)
  await start($)
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  await ui.press({ key: 'agents-up' })
  expect((store.get('view') as { order: string[] }).order.indexOf('agents')).toBe(0)
  await ui.unmount()
  const small = await $.ui.mount({ ...pane('widget'), surface: 'desktop' })
  expect(await small.find({ type: 'Text', text: 'Nobody at work' })).toBeDefined()
  await small.unmount()
})

test('context, cost and tokens show, and a subagent adds no tokens', async ($, on) => {
  engine(on)
  await start($)
  const usage = { input_tokens: 7_000, output_tokens: 59_000, cache_creation_input_tokens: 220_000, cache_read_input_tokens: 5_400_000 }
  const end = { answer: 'x', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', usage }
  await $.turn.complete(end as never)
  await $.turn.complete({ ...end, agentId: 'agent-x' } as never)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...pane(), surface })
    for (const text of ['Context', '54K of 200K', '27%', '$4.29', '59K out', '227K in · 5.4M cached']) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    await ui.unmount()
  }
})

test('the panel opens by itself in the desktop app', async ($, on) => {
  const { opened } = engine(on)
  await $.session.start({ cwd: 'C:/work/game', surface: null, isInteractive: false })
  expect(opened).toEqual(['live-status'])
  await $.prompt.submit({ text: 'hi' } as never)
  expect(opened.length).toBe(2)
})

test('once closed by the person it opens only when asked for', async ($, on) => {
  const { opened } = engine(on)
  // The kit raises no close of the person's, so this stands for what one leaves.
  on('state.get', { plugin: 'live-status', key: 'isClosed' }, () => ({ value: { value: true, version: 1 } }) as never)
  await start($)
  await $.prompt.submit({ text: 'hi' } as never)
  expect(opened.length).toBe(0)
})

test('the sums', () => {
  expect([850, 1_000, 9_960, 59_400, 999_600, 5_400_000].map(compact)).toEqual(['850', '1K', '10K', '59K', '1M', '5.4M'])
  const steps = applyPlanCall([], { items: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'pending' }] }, 10)
  const moved = applyPlanCall(steps, { advance: true }, 20)
  expect(moved.map(s => s.status)).toEqual(['done', 'active'])
  expect(applyPlanCall(moved, { items: [{ content: 'b', status: 'in_progress' }] }, 30)[0]!.startedAt).toBe(20)
  expect(tally(moved, [], true).percent).toBe(50)

  const at = (used: number, hours: number) => [{ kind: 'five_hour', percentUsed: used, resetsAt: new Date(NOW + hours * HOUR).toISOString() }]
  expect(paceText(at(50, 2), NOW)?.isShort).toBe(false)
  expect(paceText(at(80, 4), NOW)?.text).toBe('5 hours: runs out in about 15 min at this pace')
  expect(paceText(at(5, 4.95), NOW)).toBeNull()

  expect(typical([1, 2])).toBeUndefined()
  expect(typical([9, 1, 5])).toBe(5)
  expect(etaText({ startedAt: 0, endsAt: 10, source: 'agent' }, 20)).toBe('longer than expected')
  expect(roleOf('Explore', 'test it').role).toBe('scout')
  expect(roleOf('general-purpose', 'Build the menu').role).toBe('developer')
  expect(['Source game assets', 'Upgrade system concept', 'Playable game base'].map(t => roleOf('general-purpose', t).role)).toEqual(['artist', 'planner', 'developer'])
  expect(new Set(Array.from({ length: 21 }, (_, look) => avatar('developer', true, look))).size).toBe(21)

  const map = { goal: '', phases: MAP.phases.map(p => ({ status: 'pending', ...p, items: (p.items ?? []).map((title, i) => ({ title, isDone: i === 0 })) })) } as Roadmap
  expect(roadmapStats(map).percent).toBe(50)
  expect(roadmapStats(map).left).toBe('3–5 h left')
  expect(markPhase(map, 3, 1, 'done').phases[3]!.status).toBe('done')
  expect(moveCard(CARDS, ['limits', 'agents'], 'agents', -1)[0]).toBe('agents')
  expect(fullOrder(['nope'])).toEqual(CARDS)
  expect(newestFirst([{ path: 'C:/a.png', caption: '', at: 2 }], [{ path: 'C:\\A.png', caption: 'Mine', at: 5 }, { path: 'C:/b.png', caption: '' }]).map(p => [p.caption, p.at])).toEqual([['Mine', 5], ['', undefined]])
})

test('an agent the engine no longer lists stops counting as at work, and leaves no time behind', async ($, on) => {
  const { store, clock, running } = engine(on)
  await start($)
  await spawn($, 'lost', 'Explore')
  running.length = 0
  await clock.advance(10_000)
  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '1 at work' })).toBeDefined()
  await clock.advance(30_000)
  expect(await ui.find({ type: 'Text', text: '1 done' })).toBeDefined()
  expect(store.get('runs:Explore')).toBeUndefined()
  await ui.unmount()
})
