import {expect,test} from 'vitest'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Identity} from '../server/identity.ts'

test('legacy admin grants and pending invitations are inert, blocked IDs stay blocked',({onTestFinished})=>{
  const dir=mkdtempSync(join(tmpdir(),'identity-')),file=join(dir,'legacy.sqlite')
  const db=new DatabaseSync(file)
  db.exec(`CREATE TABLE members(id TEXT PRIMARY KEY,email TEXT UNIQUE,permissions TEXT,active INTEGER);
    INSERT INTO members VALUES('user_admin','a@example.org','{"role":"admin","finance":["saldo"]}',1),('user_block','b@example.org','{}',0);
    CREATE TABLE invites(email TEXT PRIMARY KEY,ref TEXT UNIQUE,expires INTEGER,permissions TEXT,state TEXT);
    INSERT INTO invites VALUES('c@example.org','old',9999999999999,'{"role":"admin"}','sent')`)
  db.close()
  const ids=new Identity(file,'user_primary')
  onTestFinished(()=>{ids.close();unlinkSync(file);rmdirSync(dir)})
  expect(ids.member('user_admin')).toEqual({id:'user_admin',role:'viewer'})
  expect(ids.login({id:'user_new',email:'c@example.org'})?.role).toBe('viewer')
  expect(ids.login({id:'user_block',email:'b@example.org'})).toBeNull()
})
