import { useEffect, useState } from 'react'
import type { Batch, Preview, Query, Receipt, Row, SavedRow } from '../../shared/finance.ts'
import type { Report } from '../../shared/report.ts'
import { mutate } from '../api.ts'

const base = '/api/finance'
export const preview = (batch: Batch) => mutate<Preview>(`${base}/preview`, batch)
export async function apply(batch: Batch, ticket: string) {
  const receipt = await mutate<Receipt>(`${base}/apply`, { batch, ticket })
  window.dispatchEvent(new Event('finance-change'))
  return receipt
}

export function useFinanceRevision() {
  const [revision, set] = useState(0)
  useEffect(() => {
    const update = () => set((n) => n + 1)
    window.addEventListener('finance-change', update)
    return () => window.removeEventListener('finance-change', update)
  }, [])
  return revision
}

export function queryString(q: Query) {
  return new URLSearchParams(Object.entries(q).filter(([, v]) => !!v)).toString()
}

async function get<T>(url: string, signal: AbortSignal): Promise<T> {
  const result = await fetch(base + url, { signal })
  if (!result.ok) throw Error('Data keuangan belum tersedia. Periksa rentang tanggal dan koneksi lokal.')
  return result.json()
}

async function allRows(url: string, signal: AbortSignal) {
  const rows: SavedRow[] = []
  let next: string | null = null,
    revision: number | undefined
  do {
    const page: { rows: SavedRow[]; next: string | null; revision: number } = await get(
      url + (next ? `&cursor=${next}` : ''),
      signal,
    )
    if (revision !== undefined && page.revision !== revision)
      throw Error('Data berubah. Muat ulang halaman.')
    revision = page.revision
    rows.push(...page.rows)
    next = page.next
  } while (next)
  return rows
}

function useRead<T>(url: string, read: (url: string, signal: AbortSignal) => Promise<T>) {
  const revision = useFinanceRevision()
  const [result, set] = useState<{ url: string; data: T | null; error: string | null }>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    read(url, signal).then(
      (data) => {
        if (!signal.aborted) set({ url, data, error: null })
      },
      (err) => {
        if (!signal.aborted) set({ url, data: null, error: err.message })
      },
    )
    return () => controller.abort()
  }, [url, read, revision])
  return result?.url === url ? result : { data: null, error: null }
}

export function useReport(q: Query) {
  return useRead<Report>(`/report?${queryString(q)}`, get)
}
export function useRows(q: Query, kind?: Row['kind']) {
  const { data, error } = useRead(`/rows?${queryString(q)}${kind ? '&kind=' + kind : ''}`, allRows)
  return { rows: data ?? [], error, loading: data === null && !error }
}
