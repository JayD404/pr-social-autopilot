import { z } from 'zod'

export const idSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/)
const safeText = (text: string) => !/-----BEGIN [^\r\n]*PRIVATE KEY-----|ibssh_|\b(?:password|token|cookie|sessionid|authorization)\s*[:=]/i.test(text)
const label = z.string().trim().min(1).max(100).refine(safeText)
const percent = z.number().min(0).max(100)

export const accountSchema = z.strictObject({
  id: idSchema,
  alias: label,
  username: z.string().trim().max(100).refine(safeText).default(''),
  email: z.union([z.literal(''), z.email().max(254)]).default(''),
  profile: z.string().trim().max(150).refine(safeText).default(''),
  serverId: idSchema,
  notes: z.string().max(4000).refine(safeText).default(''),
  createdDate: z.union([z.literal(''), z.iso.date()]).default(''),
})

export const serverSchema = z.strictObject({
  id: idSchema,
  label,
  kind: z.enum(['instabox', 'lightsail']),
  alias: z.union([z.literal(''), z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)]),
  interval: z.int().min(30).max(900),
  paused: z.boolean(),
})

export const preferencesSchema = z.strictObject({
  timezone: z.string().max(100).refine(timeZone => {
    try {
      new Intl.DateTimeFormat('id-ID', { timeZone })
      return true
    } catch { return false }
  }),
  cpu: percent,
  ram: percent,
  disk: percent,
})

export type Account = z.infer<typeof accountSchema>
export type Server = z.infer<typeof serverSchema>
export type Preferences = z.infer<typeof preferencesSchema>
export type Inventory = { accounts: Account[]; servers: Server[]; preferences: Preferences }

export const backupSchema = z.strictObject({
  version: z.literal(1),
  accounts: z.array(accountSchema).max(100),
  servers: z.array(serverSchema.omit({ alias: true, paused: true })).max(50),
  preferences: preferencesSchema,
}).refine(({ accounts, servers }) => {
  const serverIds = new Set(servers.map(s => s.id))
  return serverIds.size === servers.length && accounts.every(a => serverIds.has(a.serverId))
    && new Set(accounts.map(a => a.id)).size === accounts.length
    && new Set(accounts.map(a => a.alias.toLowerCase())).size === accounts.length
}, 'ID, alias akun, atau referensi server tidak valid.')

export type BackupV1 = z.infer<typeof backupSchema>
export type Conflict = { entity: 'server' | 'account'; field: 'id' | 'alias'; value: string }
