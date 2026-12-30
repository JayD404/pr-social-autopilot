import type { Row, Source } from './finance.ts'

export type Metric = {
  value: string | null
  asOf: string | null
  source: Source | null
  stale: boolean
  partial: boolean
  count?: number
  originalUsd?: string
}

export type AccountReport = {
  id: string
  alias: string
  stats: Record<string, Metric>
  networks: Record<string, Metric>
  linked: Row[]
  methods: Row[]
  archived: boolean
  earnings: Metric
}

export type Report = {
  revision: number
  cards: Record<
    'balance' | 'today' | 'paidOut' | 'profit' | 'earnings' | 'expenses' | 'adjustments',
    Metric
  >
  accounts: AccountReport[]
  series: {
    date: string
    earnings: string | null
    expenses: string | null
    adjustments: string | null
    profit: string | null
    partial: boolean
  }[]
  expenses: Row[]
  notifications: string[]
  coverage: {
    observed: number
    expected: number
    missingRate: boolean
    provisional: boolean
    unresolved: boolean
  }
}
