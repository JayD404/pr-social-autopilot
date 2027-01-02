import { createRemoteJWKSet, jwtVerify } from 'jose'

export function cloudflareAccess(env:NodeJS.ProcessEnv){
  const {PANEL_ORIGIN:origin,CF_ACCESS_ISSUER:issuer,CF_ACCESS_AUDIENCE:audience}=env
  if(!origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || new URL(origin).origin!==origin)
    throw Error('PANEL_ORIGIN HTTPS wajib untuk produksi.')
  if(env.PANEL_AUTH_MODE==='clerk')return {origin,host:new URL(origin).host,verify:null}
  if(env.PANEL_AUTH_MODE!=='cloudflare-clerk')throw Error('PANEL_AUTH_MODE tidak valid.')
  if(!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience?.trim()){
    throw Error('Konfigurasi domain dan Cloudflare Access wajib untuk produksi.')
  }
  const keys=createRemoteJWKSet(new URL('/cdn-cgi/access/certs',issuer))
  return {origin,host:new URL(origin).host,async verify(assertion:string){
    const {payload}=await jwtVerify(assertion,keys,{issuer,audience,algorithms:['RS256'],requiredClaims:['exp','email','sub']})
    if(typeof payload.email!=='string'||!payload.email.trim()||!payload.exp)throw Error('Identitas Access tidak valid.')
    return {email:payload.email.toLowerCase(),expires:payload.exp*1000}
  }}
}
