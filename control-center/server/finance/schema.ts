import type { DatabaseSync } from 'node:sqlite'
import type { Row } from '../../shared/finance.ts'

const owner = 'accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT'
const amount = 'amount INTEGER NOT NULL CHECK(amount >= 0)'
const currency = "currency TEXT NOT NULL CHECK(currency IN ('USD','IDR'))"
const columns = {
  stat: `${owner}, field TEXT NOT NULL, network TEXT NOT NULL DEFAULT '', value ANY NOT NULL
    CHECK(CASE WHEN field IN ('trusted','badge') THEN typeof(value)='text' ELSE typeof(value)='integer' AND value>=0 END),
    UNIQUE(accountId,field,observedAt,network)`,
  linked: `${owner}, network TEXT NOT NULL, handle TEXT NOT NULL, followers INTEGER NOT NULL,
    tasks INTEGER NOT NULL, status TEXT NOT NULL, UNIQUE(accountId,network,handle,observedAt)`,
  day: `${owner}, ${amount}, provisional INTEGER NOT NULL, UNIQUE(accountId,date)`,
  adjustment: `${owner}, ref TEXT NOT NULL, amount INTEGER NOT NULL, included INTEGER, UNIQUE(accountId,ref)`,
  withdrawal: `${owner}, ref TEXT, ${amount}, method TEXT NOT NULL, masked TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Pending','Paid','Rejected')), UNIQUE(accountId,ref)`,
  expense: `accountId TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
    serverId TEXT REFERENCES servers(id) ON DELETE SET NULL, serverLabel TEXT,
    category TEXT NOT NULL, ${currency}, ${amount}, lockedRate INTEGER CHECK(lockedRate > 0)`,
  method: `${owner}, method TEXT NOT NULL, minimum INTEGER NOT NULL CHECK(minimum >= 0),
    masked TEXT NOT NULL, UNIQUE(accountId,method)`,
  rate: 'idrPerUsd INTEGER NOT NULL CHECK(idrPerUsd > 0), UNIQUE(date)',
  preference: currency,
  archive: `${owner}, archived INTEGER NOT NULL, UNIQUE(accountId)`,
} satisfies Record<Row['kind'], string>

export const financeKinds = Object.keys(columns) as Row['kind'][]
// Parent-first order for backup and restore. Schema version belongs to the installation.
export const financeTables = [
  'finance_batches',
  ...financeKinds.map((kind) => `finance_${kind}`),
  'finance_revisions',
  'finance_reminders',
] as const

export function migrateFinance(db: DatabaseSync): void {
  db.exec('SAVEPOINT finance_migration')
  try {
    db.exec('CREATE TABLE IF NOT EXISTS finance_schema(version INTEGER PRIMARY KEY) STRICT')
    const version = db.prepare('SELECT max(version) AS version FROM finance_schema').get()?.version
    if (version === null) {
      db.exec(`CREATE TABLE finance_batches (
        revision INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, recordedAt TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('manual','ocr','csv'))
      ) STRICT`)
      for (const kind of financeKinds) {
        db.exec(`CREATE TABLE finance_${kind} (
          id TEXT PRIMARY KEY, date TEXT NOT NULL, observedAt TEXT NOT NULL,
          batchId TEXT NOT NULL REFERENCES finance_batches(id), ${columns[kind]}
        ) STRICT`)
      }
      db.exec(`
        CREATE UNIQUE INDEX finance_one_preference ON finance_preference((1));
        CREATE INDEX finance_wd_match ON finance_withdrawal(accountId,date,amount,method);
        CREATE INDEX finance_cost_match ON finance_expense(accountId,date,amount,currency,category);
        CREATE TABLE finance_revisions (
          batchId TEXT NOT NULL REFERENCES finance_batches(id), kind TEXT NOT NULL, rowId TEXT NOT NULL,
          accountId TEXT REFERENCES accounts(id) ON DELETE RESTRICT, beforeRow TEXT, afterRow TEXT,
          PRIMARY KEY(batchId,kind,rowId)
        ) STRICT;
        CREATE INDEX finance_history ON finance_revisions(accountId);
        CREATE TABLE finance_reminders (
          batchId TEXT NOT NULL REFERENCES finance_batches(id), accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
          kind TEXT NOT NULL, rowId TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(batchId,kind,rowId)
        ) STRICT;
        INSERT INTO finance_schema VALUES (1);
      `)
    } else if (version !== 1) throw new Error('Versi basis data keuangan tidak didukung.')
    db.exec('RELEASE finance_migration')
  } catch (error) {
    db.exec('ROLLBACK TO finance_migration; RELEASE finance_migration')
    throw error
  }
}
