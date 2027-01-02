import { DatabaseSync } from 'node:sqlite'
import { EventEmitter } from 'node:events'
import type { Directory, Member, Profile } from '../shared/access.ts'

export class Identity {
  private db: DatabaseSync
  private changes = new EventEmitter()
  private cleanup: ReturnType<typeof setTimeout> | undefined
  readonly owner: string

  constructor(file:string, owner:string) {
    if (!/^user_[a-zA-Z0-9]+$/.test(owner)) throw Error('CLERK_OWNER_ID belum valid.')
    this.owner=owner
    this.db=new DatabaseSync(file)
    this.db.exec(`CREATE TABLE IF NOT EXISTS profiles(
      id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, avatar TEXT,
      joined INTEGER, lastLogin INTEGER, blocked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS audit(at INTEGER,actor TEXT,action TEXT,target TEXT,result TEXT)`)
    // Preserve legacy blocks, never import grants or invitations. Clerk ID, not email, is the key.
    if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='members'").get()){
      this.db.exec(`INSERT OR IGNORE INTO profiles(id,email,blocked)
        SELECT id,email,CASE WHEN active=1 THEN 0 ELSE 1 END FROM members`)
    }
    this.expireAudit()
  }
  private expireAudit(){
    const retention=90*86400000
    this.db.prepare('DELETE FROM audit WHERE at<=?').run(Date.now()-retention)
    const oldest=this.db.prepare('SELECT MIN(at) AS at FROM audit').get()?.at
    const delay=oldest==null ? 86400000 : Math.min(86400000,Math.max(1,Number(oldest)+retention-Date.now()))
    this.cleanup=setTimeout(()=>this.expireAudit(),delay).unref()
  }
  close(){clearTimeout(this.cleanup);this.db.close()}
  watch(id:string,fn:()=>void){
    this.changes.on(id,fn)
    return ()=>this.changes.off(id,fn)
  }
  member(id:string):Member|null {
    if(id===this.owner)return {id,role:'primary'}
    return this.db.prepare('SELECT 1 FROM profiles WHERE id=? AND blocked=0').get(id)?{id,role:'viewer'}:null
  }
  login({id,email,name='',avatar='',lastLogin=null}:Profile):Member|null {
    const row=this.db.prepare('SELECT * FROM profiles WHERE id=?').get(id)
    if(row?.blocked && id!==this.owner)return null
    if(!row || row.email!==email || row.name!==name || row.avatar!==avatar || row.lastLogin!==lastLogin){
      this.db.prepare(`INSERT INTO profiles(id,email,name,avatar,joined,lastLogin) VALUES(?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name,avatar=excluded.avatar,lastLogin=excluded.lastLogin`)
        .run(id,email,name,avatar,Date.now(),lastLogin)
      if(!row)this.db.prepare('INSERT INTO audit VALUES(?,?,?,?,?)').run(Date.now(),id,'Bergabung',email,'Berhasil')
    }
    return this.member(id)
  }
  setBlocked(id:string,blocked:boolean){
    if(id===this.owner)throw Error('Primary tidak bisa diblokir.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row=this.db.prepare('UPDATE profiles SET blocked=? WHERE id=? AND blocked<>? RETURNING email').get(+blocked,id,+blocked)
      if(!row)throw Error('Status tidak berubah.')
      this.db.prepare('INSERT INTO audit VALUES(?,?,?,?,?)').run(Date.now(),this.owner,blocked?'Blokir':'Buka blokir',row.email,'Berhasil')
      this.db.exec('COMMIT')
    }catch(error){this.db.exec('ROLLBACK');throw error}
    this.changes.emit(id)
  }
  directory():Directory {
    const users=this.db.prepare('SELECT * FROM profiles ORDER BY (id=?) DESC,joined DESC').all(this.owner).map(r=>({
      id:String(r.id),email:String(r.email),name:String(r.name??''),avatar:String(r.avatar??''),
      joined:r.joined===null?null:Number(r.joined),lastLogin:r.lastLogin===null?null:Number(r.lastLogin),
      role:r.id===this.owner?'primary' as const:'viewer' as const,blocked:r.id!==this.owner && !!r.blocked,
    }))
    const audit=this.db.prepare('SELECT * FROM audit WHERE at>? ORDER BY rowid DESC LIMIT 100').all(Date.now()-90*86400000) as Directory['audit']
    return {users,audit}
  }
}
