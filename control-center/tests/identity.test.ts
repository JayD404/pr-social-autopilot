import {expect,test} from 'vitest'
import {Identity} from '../server/identity.ts'
import {authorize} from '../shared/access.ts'

test('only configured Primary controls the dashboard; blocks survive sign-in',({onTestFinished})=>{
  expect(()=>new Identity(':memory:','')).toThrow()
  const ids=new Identity(':memory:','user_owner')
  onTestFinished(()=>ids.close())
  const profile={id:'user_first',email:'a@example.org',lastLogin:100}
  expect(ids.login(profile)?.role).toBe('viewer')
  expect(ids.login({...profile,id:ids.owner,email:'p@example.org'})?.role).toBe('primary')
  expect(()=>ids.setBlocked(ids.owner,true)).toThrow()
  ids.setBlocked(profile.id,true)
  expect(ids.login({...profile,email:'new@example.org'})).toBeNull()
  ids.setBlocked(profile.id,false)
  expect(ids.login({...profile,lastLogin:200})?.role).toBe('viewer')
  expect(ids.directory().users.find(u=>u.id===profile.id)?.lastLogin).toBe(200)
  expect(ids.directory().audit[0].action).toBe('Buka blokir')
})

test('viewer is read-only; unknown routes denied even to Primary',()=>{
  expect(authorize({role:'viewer'},'GET','/logs')).toBe(true)
  for(const path of ['/settings','/reports','/api/users','/api/finance/report','/api/backup'])
    expect(authorize({role:'viewer'},'GET',path)).toBe(false)
  expect(authorize({role:'viewer'},'POST','/api/accounts')).toBe(false)
  expect(authorize({role:'primary'},'GET','/api/new')).toBe(false)
  expect(authorize({role:'primary'},'POST','/api/notifications/subscribe')).toBe(true)
})
