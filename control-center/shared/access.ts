export type Access = {role:'primary'|'viewer'}
export type Member = Access & {id:string}
export type Profile = {id:string;email:string;name?:string;avatar?:string;lastLogin?:number|null}
export type Directory = {
  users:(Member & Profile & {blocked:boolean;joined:number|null})[]
  audit:{at:number;actor:string;action:string;target:string;result:string}[]
}

export function authorize(access:Access, method:string, path:string) {
  const primary=access.role==='primary'
  if (method==='GET'||method==='HEAD') {
    if (['/','/accounts','/servers','/activity','/logs','/alerts','/api/me','/api/events','/api/snapshot','/api/operations'].includes(path)) return true
    return primary && (['/saldo','/withdrawals','/reports','/settings','/users','/api/users','/api/audit','/api/backup','/api/finance/backup','/api/notifications',
      '/api/finance/report','/api/finance/rows','/api/finance/export','/api/finance/summary.csv'].includes(path) || /^\/api\/finance\/template\/[\w-]+$/.test(path))
  }
  if (!primary) return false
  if (method==='DELETE') return /^\/api\/(accounts|servers)\/[\w-]+$/.test(path)
  if (method!=='POST') return false
  if (['/api/accounts','/api/alerts/ack','/api/notifications/read-all'].includes(path) || /^\/api\/servers\/(apply|probe|poll|pause|rollback)$/.test(path)) return true
  return ['/api/preferences','/api/balance-settings','/api/restore','/api/users',
    '/api/finance/preview','/api/finance/apply','/api/finance/restore/preview','/api/finance/restore/apply',
    '/api/notifications/settings','/api/notifications/subscribe','/api/notifications/unsubscribe','/api/notifications/test'].includes(path)
}
