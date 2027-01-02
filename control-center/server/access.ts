import type { Express, Request, RequestHandler } from 'express'
import { z } from 'zod'
import { authorize, type Profile } from '../shared/access.ts'
import { pagePaths } from '../shared/pages.ts'
import type { Identity } from './identity.ts'
import type { cloudflareAccess } from './cloudflare.ts'
import { publicPages } from './publicPages.ts'

export interface Auth {
  edge?:ReturnType<typeof cloudflareAccess>
  ids: Identity
  publishableKey:string
  middleware:RequestHandler
  session(req:Request):Promise<(Profile & {expires:number})|null>
}
const pages:string[]=Object.values(pagePaths)

export function protect(app:Express,auth:Auth,dist:string){
  const {ids}=auth
  for(const {path,html} of publicPages)app.get(path,(_req,res)=>res.type('html').send(html))
  const limits=new Map<string,{until:number,reads:number,writes:number}>()
  let sweep=0
  app.get('/api/auth-config',(_req,res)=>res.json({publishableKey:auth.publishableKey}))
  app.get(['/login','/register'],(_req,res)=>res.sendFile('index.html',{root:dist}))
  app.use((req,res,next)=>{
    if(['GET','HEAD'].includes(req.method) && /^\/(assets\/[^/]+|favicon\.svg|push\.js|ocr\/[^/]+)$/.test(req.path)) return next()
    if(!pages.includes(req.path)&&!req.path.startsWith('/api/')) return res.status(404).json({message:'Tidak ditemukan.'})
    auth.middleware(req,res,next)
  })
  app.use(async(req,res,next)=>{
    if(!pages.includes(req.path)&&!req.path.startsWith('/api/')) return next()
    const session=await auth.session(req)
    if(!session || !(session.expires>Date.now())) return pages.includes(req.path)?res.redirect('/login'):res.status(401).json({message:'Silakan masuk.'})
    if(auth.edge?.verify && (res.locals.access?.email!==session.email || !(res.locals.access.expires>Date.now())))
      return res.status(403).json({message:'Gunakan email yang sama untuk Cloudflare dan Google.'})
    if(auth.edge && req.path.startsWith('/api/')){
      const now=Date.now()
      if(now>=sweep){
        for(const [id,item] of limits)if(item.until<=now)limits.delete(id)
        sweep=now+60000
      }
      let item=limits.get(session.id)
      if(!item || item.until<=now){
        item={until:now+60000,reads:0,writes:0}
        limits.set(session.id,item)
      }
      const read=req.method==='GET'||req.method==='HEAD'
      if(read ? ++item.reads>300 : ++item.writes>60)
        return res.set('Retry-After',String(Math.ceil((item.until-now)/1000))).sendStatus(429)
    }
    const member=ids.login(session)
    if(!member)return pages.includes(req.path)?res.redirect('/login'):res.status(403).json({message:'Akses diblokir.'})
    if(!authorize(member,req.method,req.path)){
      if(!authorize({role:'primary'},req.method,req.path))return res.status(404).json({message:'Tidak ditemukan.'})
      return res.status(403).json({message:'Akses ditolak.'})
    }
    if(req.path==='/api/me')return res.json(member)
    res.locals.member=member
    res.locals.expires=Math.min(session.expires,res.locals.access?.expires??Infinity)
    next()
  })
  app.get('/api/users',(_req,res)=>res.json(ids.directory()))
  app.get('/api/audit',(_req,res)=>res.json(ids.directory().audit))
  app.post('/api/users',(req,res)=>{
    const {id,blocked}=z.strictObject({id:z.string().min(1),blocked:z.boolean()}).parse(req.body)
    if(id===ids.owner)return res.status(403).json({message:'Primary tidak bisa diblokir.'})
    ids.setBlocked(id,blocked)
    res.sendStatus(204)
  })
}
