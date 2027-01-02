import { once } from 'node:events'
import { expect,test } from 'vitest'
import { createApp } from '../server/http.ts'
import { createMonitor } from '../server/monitor.ts'
import { openStore } from '../server/store.ts'
import { fixtureAccess } from './fixtureAccess.ts'

test('anonymous, viewer and revocation boundaries including live SSE',async({onTestFinished})=>{
  const store=openStore(':memory:')
  const monitor=createMonitor(store,async()=>{throw Error()})
  const auth=fixtureAccess()
  let id=''
  let hidden=false
  auth.session=async()=>id?{id,expires:Date.now()+60000,email:'a@example.org'}:null
  const original=monitor.snapshot
  monitor.snapshot=()=>{
    const s=original()
    s.accounts[0].notes='PRIVATE'
    s.accounts[0].alias='PRIVATE@example.org'
    s.servers[0].label='PRIVATE 10.0.0.1'
    s.health[s.servers[0].id]={error:'PRIVATE',connected:false,lastSuccess:null,stale:true}
    s.processes[s.accounts[0].id]={running:true,lastActivity:1,reason:'PRIVATE',events:[{id:'PRIVATE',at:1,level:'info',type:'review',message:'PRIVATE'}]}
    s.alerts.push({id:'PRIVATE',serverId:s.servers[0].id,message:'Koneksi SSH terputus',at:1,read:false})
    s.balanceSettings.limit='12345678'
    if(hidden)s.alerts.unshift({id:'1',serverId:s.servers[0].id,message:'Saldo PRIVATE',at:2,read:false})
    return s
  }
  const server=createApp(store,monitor,auth,0).listen(0,'127.0.0.1')
  onTestFinished(()=>{server.closeAllConnections();server.close();monitor.close();store.close();auth.ids.close()})
  await once(server,'listening')
  const address=server.address()
  if(!address||typeof address==='string')throw Error()
  const origin=`http://127.0.0.1:${address.port}`
  for(const path of ['/api/snapshot','/api/backup','/api/events','/api/operations','/api/notifications'])
    expect((await fetch(origin+path)).status).toBe(401)
  expect((await fetch(origin+'/',{redirect:'manual'})).status).toBe(302)
  id='user_viewer'
  expect(await (await fetch(origin+'/api/me')).json()).toEqual({id,role:'viewer'})
  for(const path of ['/api/backup','/api/users','/api/finance/export','/saldo','/settings','/reports','/withdrawals','/api/notifications','/api/audit']) expect((await fetch(origin+path)).status).toBe(403)
  const operations=await (await fetch(origin+'/api/operations')).json()
  expect(operations.servers).toBeDefined()
  expect(operations.system).toBeUndefined()
  const snapshot=await (await fetch(origin+'/api/snapshot')).json()
  expect(snapshot.alerts).toHaveLength(1)
  hidden=true
  expect((await (await fetch(origin+'/api/snapshot')).json()).alerts).toEqual(snapshot.alerts)
  expect(snapshot).not.toHaveProperty('csrf')
  expect(snapshot).not.toHaveProperty('balances')
  expect(snapshot.processes[snapshot.accounts[0].id].events[0].type).toBe('review')
  expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE|12345678/)
  const stream=await fetch(origin+'/api/events')
  const reader=stream.body!.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).not.toMatch(/PRIVATE|12345678|event: finance/)
  auth.ids.setBlocked(id,true)
  expect((await reader.read()).done).toBe(true)
  expect((await fetch(origin+'/api/snapshot')).status).toBe(403)
  id=auth.ids.owner
  const primary=await (await fetch(origin+'/api/snapshot')).json()
  expect(primary.accounts[0].notes).toBe('PRIVATE')
  const post=(path:string,body:unknown)=>fetch(origin+path,{method:'POST',headers:{origin,'Content-Type':'application/json','X-CSRF-Token':primary.csrf},body:JSON.stringify(body)})
  expect((await post('/api/invitations',{})).status).toBe(404)
  expect((await post('/api/claim',{})).status).toBe(404)
  expect((await post('/api/users',{id,blocked:true})).status).toBe(403)
  expect((await post('/api/users',{id:'user_viewer',blocked:false,role:'admin'})).ok).toBe(false)
  expect((await post('/api/users',{id:'user_viewer',blocked:false})).status).toBe(204)
  expect((await post('/api/notifications/test',{})).status).toBe(409)
  id='user_viewer'
  for(const path of ['/api/servers/poll','/api/notifications/test','/api/notifications/subscribe','/api/users','/api/alerts/ack'])
    expect((await post(path,{})).status).toBe(403)
})
