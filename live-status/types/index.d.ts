export type Status = 'pending' | 'active' | 'done'

/** One step of the session's task list. */
export type Step = { id: string; title: string; status: Status; startedAt?: number; endedAt?: number }

/** A time estimate: when it should finish, and whether an agent said so or past runs did. */
export type Eta = { startedAt: number; endsAt: number; source: 'agent' | 'history' }

export type Agent = {
  id: string
  type: string
  label: string
  role: string
  /** Tells agents of one role apart: 0 or none is the role's own look. */
  look?: number
  task: string
  doing: string
  status: 'working' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  eta?: Eta
}

export type Lead = { isBusy: boolean; startedAt: number; endedAt?: number; doing: string; eta?: Eta }

export type Phase = {
  title: string
  items: { title: string; isDone: boolean }[]
  hours?: [number, number]
  status: Status | 'waiting'
}

export type Roadmap = { goal: string; phases: Phase[] }

export type Suggestion = { id: string; text: string; by: string }

/** `at`: when it was made or shown; a list kept from an older version has none. */
export type Picture = { path: string; caption: string; at?: number }

export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** What the session has used: how full its context is, and its estimated cost. */
export type Session = { contextTokens: number | null; window: number; percent: number | null; costUsd: number | null }

/** The main conversation's tokens; a subagent's show in the cost alone. */
export type Tokens = { input: number; output: number; cached: number }

export type CardId = 'limits' | 'approval' | 'agents' | 'suggestions' | 'pictures' | 'roadmap'

export type View = { order: CardId[]; isBellOn: boolean }

declare module 'claude-code' {
  interface PluginState {
    'live-status': {
      now: number
      limits: Limit[]
      session: Session | null
      tokens: Tokens
      steps: Step[]
      lead: Lead
      agents: Agent[]
      roadmap: Roadmap | null
      suggestions: Suggestion[]
      picked: string[]
      pictures: Picture[]
      pictureAt: number
      view: View
      // Which "show all" lists are open.
      isStepsOpen: boolean
      isPhasesOpen: boolean
      // Whether this session's model was told of a roadmap kept from an earlier one.
      isRoadmapTold: boolean
      // The person closed the panel: it stays closed until they ask for it.
      isClosed: boolean
    }
  }
}
