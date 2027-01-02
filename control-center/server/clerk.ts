import { clerkMiddleware, createClerkClient, getAuth } from '@clerk/express'
import { Identity } from './identity.ts'
import type { Auth } from './access.ts'
import type { Profile } from '../shared/access.ts'
import { cloudflareAccess } from './cloudflare.ts'
import type { User } from '@clerk/express'

export function googleAddress(user:Pick<User,'banned'|'locked'|'primaryEmailAddress'|'externalAccounts'>){
  const primary=user.primaryEmailAddress
  if(user.banned||user.locked||primary?.verification?.status!=='verified')return null
  const email=primary.emailAddress.toLowerCase()
  const linked=user.externalAccounts.some(a=>['google','oauth_google'].includes(a.provider)&&a.verification?.status==='verified'&&a.emailAddress.toLowerCase()===email)
  return linked?email:null
}

export function clerkAuth(file:string,port:number):Auth {
  const production=port===3000
  const edge=production?cloudflareAccess(process.env):undefined
  const {CLERK_SECRET_KEY:secretKey,CLERK_OWNER_ID:owner}=process.env
  const publishableKey=production?process.env.CLERK_PUBLISHABLE_KEY:process.env.VITE_CLERK_PUBLISHABLE_KEY
  if(!publishableKey?.startsWith(production?'pk_live_':'pk_test_')||!secretKey?.startsWith(production?'sk_live_':'sk_test_')||!owner) throw Error('Lengkapi konfigurasi Clerk dan ID Primary untuk lingkungan ini.')
  const client=createClerkClient({publishableKey,secretKey})
  const origin=edge?.origin??`http://127.0.0.1:${port}`
  const sessions=new Map<string,Profile & {until:number}>()
  return {
    edge,publishableKey,ids:new Identity(file,owner),
    middleware:clerkMiddleware({clerkClient:client,publishableKey,secretKey,authorizedParties:[origin]}),
    async session(req){
      const {userId,sessionClaims,sessionId}=getAuth(req,{acceptsToken:'session_token'})
      if(!userId||!sessionId||!sessionClaims?.exp||sessionClaims.azp!==origin||sessionClaims.act)return null
      const now=Date.now()
      for(const [key,item] of sessions)if(item.until<=now)sessions.delete(key)
      let cached=sessions.get(sessionId)
      if(!cached || cached.id!==userId || req.method!=='GET'){
        sessions.delete(sessionId)
        const [session,user]=await Promise.all([client.sessions.getSession(sessionId),client.users.getUser(userId)])
        const email=googleAddress(user)
        if(session.status!=='active'||session.userId!==userId||!email)return null
        cached={id:userId,email,until:now+30000,avatar:user.imageUrl,
          name:[user.firstName,user.lastName].filter(Boolean).join(' '),lastLogin:user.lastSignInAt}
        sessions.set(sessionId,cached)
      }
      return {...cached,expires:Math.min(sessionClaims.exp*1000,cached.until)}
    },
  }
}
