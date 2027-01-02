import type { Auth } from '../server/access.ts'
import { Identity } from '../server/identity.ts'

export function fixtureAccess():Auth {
  const ids=new Identity(':memory:','user_owner')
  return {ids,publishableKey:'',middleware:(_req,_res,next)=>next(),
    session:async()=>({id:ids.owner,expires:Date.now()+60000,email:'owner@example.org'})}
}
