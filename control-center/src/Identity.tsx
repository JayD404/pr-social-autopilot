import {useEffect,useState,type ReactNode} from 'react'
import {ClerkProvider,SignIn,SignUp,UserButton,useAuth,useClerk} from '@clerk/react'
import {idID} from '@clerk/localizations'
import {LockKeyhole} from 'lucide-react'
import type {Member} from '../shared/access.ts'
import {Membership} from './member.ts'
import {SignalField} from './SignalField.tsx'
import App from './App.tsx'
import './identity.css'

function Entry({children}:{children:ReactNode}){
  return <main className="entry">
    <SignalField motion={!matchMedia('(prefers-reduced-motion: reduce)').matches}/>
    <div className="entryTitle"><img alt="" width="48" src="/favicon.svg"/>PR.SOCIAL<h1>Control Center</h1>
      <p><LockKeyhole size={16}/> Masuk dengan Google untuk melihat monitoring</p>
      <nav aria-label="Informasi"><a href="/about">Tentang</a><a href="/privacy">Privasi</a><a href="/terms">Ketentuan</a></nav></div>
    <section className="entryCard" onPointerMove={event=>{
      const card=event.currentTarget,rect=card.getBoundingClientRect()
      card.style.setProperty('--x',`${event.clientX-rect.left}px`)
      card.style.setProperty('--y',`${event.clientY-rect.top}px`)
    }}>{children}</section>
  </main>
}

function Gate({userId,profile,exit}:{userId?:string;profile?:ReactNode;exit?:ReactNode}){
  const [member,setMember]=useState<Member>()
  const [error,setError]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    async function check(){
      const res=await fetch('/api/me',{signal})
      if(res.status===403){
        const {message}=await res.json()
        if(!signal.aborted)setError(message==='Akses diblokir.'||!message?'Akses diblokir':message)
        return
      }
      if(!res.ok)throw Error()
      const next:Member=await res.json()
      if(!next.id || userId && next.id!==userId)throw Error()
      if(signal.aborted)return
      if(['/login','/register'].includes(location.pathname))history.replaceState(null,'','/')
      setMember(next)
    }
    void check().catch(()=>{if(!signal.aborted)setError('Sesi tidak dapat diverifikasi')})
    return ()=>controller.abort()
  },[userId])
  if(error)return <Entry><h2>{error}</h2><p>{error==='Akses diblokir'?'Hubungi pengelola panel untuk membuka akses.':'Periksa koneksi dan akun Google yang digunakan.'}</p><button className="btn" onClick={()=>location.reload()}>Coba lagi</button> {exit}</Entry>
  if(!member)return <Entry><p role="status">Memeriksa akses…</p></Entry>
  return <Membership.Provider value={member}><App profile={profile}/></Membership.Provider>
}

function Session(){
  const {isLoaded,userId,sessionId}=useAuth()
  const {signOut}=useClerk()
  if(!isLoaded)return <Entry><p role="status">Menyiapkan login…</p></Entry>
  if(!userId)return <Entry>{location.pathname==='/register' ?
    <SignUp routing="hash" forceRedirectUrl="/login"/> : <SignIn routing="hash" forceRedirectUrl="/login"/>}</Entry>
  return <Gate key={sessionId} userId={userId} profile={<UserButton/>} exit={<button className="btn" onClick={()=>void signOut()}>Keluar</button>}/>
}

export default function Identity(){
  const [key,setKey]=useState<string|null>()
  useEffect(()=>{
    void fetch('/api/auth-config').then(r=>r.json()).then(c=>setKey(c.publishableKey??null)).catch(()=>setKey(null))
  },[])
  if(key===undefined)return <Entry><p role="status">Menghubungkan…</p></Entry>
  if(import.meta.env.MODE==='fixture' && location.host==='127.0.0.1:3117' && key==='')return <Gate/>
  if(!key)return <Entry><p role="alert">Login tidak tersedia. Periksa koneksi panel.</p></Entry>
  return <ClerkProvider publishableKey={key} localization={idID} signInUrl="/login" signUpUrl="/register" afterSignOutUrl="/login"
    appearance={{variables:{colorPrimary:'#52edc5',colorBackground:'#10191e',colorForeground:'#f1f5f5',colorMutedForeground:'#a6b8be',colorInput:'#172329',colorInputForeground:'#f1f5f5',fontFamily:'DM Sans Variable, sans-serif'}}}>
    <Session/>
  </ClerkProvider>
}
