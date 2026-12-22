import {DatabaseSync} from 'node:sqlite';
import {randomBytes,scrypt,timingSafeEqual,randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import path from 'node:path';
import {chmodSync} from 'node:fs';
const derive=promisify(scrypt);
export const validChannel=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,23}$/.test(v);
const validUser=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{3,32}$/.test(v);
const clean=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw Error('invalid input');return v.trim()};
const visibility=v=>{if(!['all','admin'].includes(v))throw Error('invalid visibility');return v};
const password=v=>{if(typeof v!=='string'||v.length<12||v.length>128)throw Error('invalid password');return v};
export class PortalStore{
 constructor(data){
  const file=path.join(data,'portal.sqlite');this.db=new DatabaseSync(file);if(process.platform!=='win32')chmodSync(file,0o600);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS channels(id TEXT PRIMARY KEY,title TEXT NOT NULL,visibility TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY,name TEXT NOT NULL,salt TEXT NOT NULL,hash TEXT NOT NULL,enabled INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,channel TEXT NOT NULL REFERENCES channels(id),title TEXT NOT NULL,starts INTEGER NOT NULL,ends INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS vod(channel TEXT NOT NULL REFERENCES channels(id),id TEXT NOT NULL,title TEXT NOT NULL,published INTEGER NOT NULL,PRIMARY KEY(channel,id));`);
  this.db.prepare('INSERT OR IGNORE INTO channels VALUES (?,?,?)').run('live','사내 방송','all');
 }
 channels(){return this.db.prepare('SELECT * FROM channels ORDER BY CASE WHEN id=\'live\' THEN 0 ELSE 1 END,id').all()}
 channel(id){return this.db.prepare('SELECT * FROM channels WHERE id=?').get(id)}
 createChannel(b){if(!validChannel(b.id)||this.channels().length>=8)throw Error('invalid channel');this.db.prepare('INSERT INTO channels VALUES (?,?,?)').run(b.id,clean(b.title,80),visibility(b.visibility??'all'));}
 removeChannel(id){this.db.prepare('DELETE FROM channels WHERE id=?').run(id)}
 updateChannel(b){if(!validChannel(b.id)||!this.channel(b.id))throw Error('invalid channel');this.db.prepare('UPDATE channels SET title=?,visibility=? WHERE id=?').run(clean(b.title,80),visibility(b.visibility),b.id);}
 users(){return this.db.prepare('SELECT id,name,enabled FROM employees ORDER BY id').all()}
 user(id){return this.db.prepare('SELECT id,name,enabled FROM employees WHERE id=?').get(id)}
 async saveUser(b){
  if(!validUser(b.id)||typeof b.enabled!=='boolean')throw Error('invalid user');
  const name=clean(b.name,80),old=this.db.prepare('SELECT * FROM employees WHERE id=?').get(b.id);
  if(!old&&this.users().length>=5000)throw Error('user limit');
  let salt=old?.salt,hash=old?.hash;
  if(b.password!==undefined&&b.password!==''){salt=randomBytes(24).toString('hex');hash=(await derive(password(b.password),salt,64)).toString('hex');}
  if(!salt||!hash)throw Error('password required');
  this.db.prepare('INSERT INTO employees VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,salt=excluded.salt,hash=excluded.hash,enabled=excluded.enabled').run(b.id,name,salt,hash,b.enabled?1:0);
 }
 async authenticate(id,pw){
  if(!validUser(id)||typeof pw!=='string'||pw.length>128)return null;
  const row=this.db.prepare('SELECT * FROM employees WHERE id=?').get(id),salt=row?.salt||'000000000000000000000000000000000000000000000000';
  const computed=await derive(pw,salt,64);const expected=Buffer.from(row?.hash||'00'.repeat(64),'hex');
  return timingSafeEqual(computed,expected)&&row?.enabled?{id:row.id,name:row.name}:null;
 }
 schedules(){return this.db.prepare('SELECT * FROM schedules ORDER BY starts LIMIT 2000').all()}
 saveSchedule(b){
  if(b.delete===true){if(typeof b.id!=='string')throw Error('invalid schedule');this.db.prepare('DELETE FROM schedules WHERE id=?').run(b.id);return;}
  const starts=Number(b.starts),ends=Number(b.ends);
  if(!this.channel(b.channel)||!Number.isSafeInteger(starts)||!Number.isSafeInteger(ends)||starts<0||ends<=starts||ends-starts>86400000||ends>8640000000000000)throw Error('invalid schedule');
  if(this.schedules().length>=2000)throw Error('schedule limit');
  this.db.prepare('INSERT INTO schedules VALUES (?,?,?,?,?)').run(randomUUID(),b.channel,clean(b.title,120),starts,ends);
 }
 vod(channel,id){return this.db.prepare('SELECT title,published FROM vod WHERE channel=? AND id=?').get(channel,id)}
 saveVod(b){if(typeof b.published!=='boolean')throw Error('invalid publication');this.db.prepare('INSERT INTO vod VALUES (?,?,?,?) ON CONFLICT(channel,id) DO UPDATE SET title=excluded.title,published=excluded.published').run(b.channel,b.id,clean(b.title,120),b.published?1:0)}
 close(){this.db.close()}
}
