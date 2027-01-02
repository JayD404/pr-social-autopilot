import {afterEach,expect,test,vi} from 'vitest'
import type {Request} from 'express'
import {clerkAuth} from '../server/clerk.ts'

const mock=vi.hoisted(()=>({getSession:vi.fn(),getUser:vi.fn(),getAuth:vi.fn()}))
vi.mock('@clerk/express',()=>({
  createClerkClient:()=>({sessions:{getSession:mock.getSession},users:{getUser:mock.getUser}}),
  clerkMiddleware:()=>()=>{},getAuth:mock.getAuth,
}))
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.resetAllMocks()})

test('production requires explicit mode, HTTPS origin and live Clerk credentials',()=>{
  vi.stubEnv('PANEL_AUTH_MODE','cloudflare-clerk')
  vi.stubEnv('PANEL_ORIGIN','https://panel.example.org')
  vi.stubEnv('CF_ACCESS_ISSUER','https://example.cloudflareaccess.com')
  vi.stubEnv('CF_ACCESS_AUDIENCE','')
  vi.stubEnv('CLERK_OWNER_ID','user_primary')
  vi.stubEnv('CLERK_PUBLISHABLE_KEY','pk_live_fixture')
  vi.stubEnv('CLERK_SECRET_KEY','sk_live_fixture')
  expect(()=>clerkAuth(':memory:',3000)).toThrow(/Cloudflare/)
  vi.stubEnv('CF_ACCESS_AUDIENCE','example')
  const auth=clerkAuth(':memory:',3000)
  expect(auth.edge?.host).toBe('panel.example.org')
  auth.ids.close()
  for(const mode of [undefined,'','none']){
    vi.stubEnv('PANEL_AUTH_MODE',mode)
    expect(()=>clerkAuth(':memory:',3000)).toThrow(/PANEL_AUTH_MODE/)
  }
  vi.stubEnv('PANEL_AUTH_MODE','clerk')
  vi.stubEnv('CF_ACCESS_AUDIENCE','')
  const direct=clerkAuth(':memory:',3000)
  expect(direct.edge?.verify).toBeNull()
  direct.ids.close()
  vi.stubEnv('PANEL_ORIGIN','http://panel.example.org')
  expect(()=>clerkAuth(':memory:',3000)).toThrow(/PANEL_ORIGIN/)
  vi.stubEnv('PANEL_ORIGIN','https://panel.example.org')
  vi.stubEnv('CLERK_SECRET_KEY','sk_test_fixture')
  expect(()=>clerkAuth(':memory:',3000)).toThrow(/Clerk/)
})

test('missing owner blocks startup; cached Clerk status expires and writes revalidate',async()=>{
  vi.useFakeTimers()
  vi.stubEnv('CLERK_OWNER_ID','')
  vi.stubEnv('CLERK_SECRET_KEY','sk_test_fixture')
  vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY','pk_test_fixture')
  expect(()=>clerkAuth(':memory:',3107)).toThrow()
  vi.stubEnv('CLERK_OWNER_ID','user_owner')
  const auth=clerkAuth(':memory:',3107)
  const userId='user_owner'
  const address={emailAddress:'owner@example.org',verification:{status:'verified'}}
  mock.getAuth.mockReturnValue({userId,sessionId:'session',sessionClaims:{azp:'http://127.0.0.1:3107',exp:Date.now()/1000+90}})
  mock.getSession.mockResolvedValue({userId,status:'active'})
  const req={method:'GET'} as Request
  mock.getUser.mockResolvedValue({primaryEmailAddress:address,externalAccounts:[]})
  expect(await auth.session(req)).toBeNull()
  mock.getUser.mockResolvedValue({primaryEmailAddress:address,externalAccounts:[{...address,provider:'oauth_google'}]})
  expect((await auth.session(req))?.expires).toBe(Date.now()+30000)
  mock.getSession.mockResolvedValue({userId,status:'revoked'})
  vi.advanceTimersByTime(30000)
  expect(await auth.session(req)).toBeNull()
  mock.getSession.mockResolvedValueOnce({userId,status:'active'})
  expect(await auth.session(req)).not.toBeNull()
  expect(await auth.session({method:'POST'} as Request)).toBeNull()
  auth.ids.close()
})
