import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { active, config, equalSecrets, isLocal, iso, json, mac, now, operation, requireValue, secretPattern, str, throttle, token, uuid } from './shared'
import type { App, Ctx, Data } from './shared'
import { objectKey } from './admin'

export const rooms = new Hono<App>()
rooms.use('/:id/*', async (c,next) => {
  requireValue(uuid.test(c.req.param('id')),404,'share_unavailable')
  if (c.req.method!=='GET') {
    requireValue(c.req.header('Origin')===new URL(c.req.url).origin,403,'origin_rejected')
  }
  await next()
})
const cookie = (id:string) => '__Host-ow_'+id
function writeCookie(c:Ctx,id:string,value:string,seconds:number) {
  setCookie(c,cookie(id),value,{httpOnly:true,secure:true,sameSite:'Strict',path:'/',maxAge:seconds})
}
async function sessionHash(c:Ctx,id:string) {
  const value = getCookie(c,cookie(id)) || ''
  if (!secretPattern.test(value)) return ''
  return mac(c.env,'session:'+id,value)
}
type Share = { id:string,mode:'link'|'code'|'email',recipient:string,email:string|null,code_hash:string|null,
  expires:number|null,max_plays:number|null,plays:number,allow_seek:number,session_minutes:number }
async function invitation(c:Ctx,id:string,body:Data):Promise<Share> {
  const ip = c.req.header('CF-Connecting-IP') || 'local'
  await throttle(c.env,'ip:'+await mac(c.env,'rate:'+new Date().toISOString().slice(0,10),ip),120,600)
  const supplied = str(body.token,64)
  requireValue(secretPattern.test(supplied),404,'share_unavailable')
  const hash = await mac(c.env,'invite:'+id,supplied)
  const share = await c.env.DB.prepare(`SELECT s.* FROM shares s WHERE s.id=? AND s.token_hash=? AND `+active)
    .bind(id,hash).first<Share>()
  requireValue(share,404,'share_unavailable')
  return share
}
rooms.post('/:id/inspect',async c=>{
  const share = await invitation(c,c.req.param('id'),await json(c))
  return c.json({mode:share.mode})
})
function emailCode() {
  // Rejection sampling gives all eight-digit codes equal probability.
  let n: number
  do { n = crypto.getRandomValues(new Uint32Array(1))[0] } while (n>=4200000000)
  return String(n%100000000).padStart(8,'0')
}
rooms.post('/:id/email',async c=>{
  const id = c.req.param('id')
  const s = await invitation(c,id,await json(c))
  requireValue(s.mode==='email' && s.email,400,'email_unavailable')
  await throttle(c.env,'resend:'+id,1,60)
  await throttle(c.env,'email:'+id,5,3600)
  const local = isLocal(c) && c.env.DEV_MAIL==='1'
  requireValue(local || (c.env.DEV_MAIL!=='1' && c.env.RESEND_API_KEY && c.env.MAIL_FROM),503,'mail_unconfigured')
  const day = new Date().toISOString().slice(0,10)
  await throttle(c.env,'mail-budget:'+day,config(c.env.DAILY_EMAIL_LIMIT,80),86400)
  const otp = emailCode()
  const hash = await mac(c.env,'otp:'+id,otp)
  const db = c.env.DB
  const update = db.prepare("UPDATE shares SET otp_hash=?,otp_expires=unixepoch()+600 WHERE id=? AND state='active'").bind(hash,id)
  if (local) {
    await db.batch([update,db.prepare('INSERT OR REPLACE INTO dev_mail(share_id,code,expires) VALUES(?,?,unixepoch()+600)').bind(id,otp)])
  } else {
    await update.run()
    let delivered = false
    try {
      const response = await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+c.env.RESEND_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({from:c.env.MAIL_FROM,to:[s.email],subject:'OpenWaves · código de acesso',text:'Seu código de acesso é '+otp+'. Ele expira em dez minutos.'})})
      delivered=response.ok
    } finally {
      if (!delivered) await db.prepare('UPDATE shares SET otp_hash=NULL,otp_expires=NULL WHERE id=? AND otp_hash=?').bind(id,hash).run()
    }
    requireValue(delivered,503,'delivery_failed')
  }
  return c.json({sent:true})
})
rooms.post('/:id/unlock',async c=>{
  const id = c.req.param('id')
  const body = await json(c)
  const s = await invitation(c,id,body)
  const db = c.env.DB
  const prior = await sessionHash(c,id)
  if (prior && await db.prepare('SELECT 1 FROM sessions WHERE hash=? AND share_id=? AND expires>unixepoch()').bind(prior,id).first()) return c.json({ok:true})
  if (s.mode!=='link') await throttle(c.env,'unlock:'+id,10,600)
  const submitted = typeof body.code==='string' && body.code.length<=128 ? body.code : ''
  let code = ''
  if (s.mode==='code') {
    code=await mac(c.env,'code:'+id,submitted)
    requireValue(s.code_hash && await equalSecrets(code,s.code_hash),403,'invalid_code')
  }
  if (s.mode==='email') {
    code=await mac(c.env,'otp:'+id,submitted)
    requireValue(await db.prepare('SELECT 1 FROM shares WHERE id=? AND otp_hash=? AND otp_expires>unixepoch()').bind(id,code).first(),403,'invalid_code')
  }
  const value = token()
  const hash = await mac(c.env,'session:'+id,value)
  const expires = Math.min(now()+s.session_minutes*60,s.expires ?? Number.MAX_SAFE_INTEGER)
  const result = await db.prepare(`INSERT INTO sessions(hash,share_id,expires)
    SELECT ?,s.id,? FROM shares s WHERE s.id=? AND `+active+` AND ?>unixepoch()
    AND (s.mode<>'email' OR (s.otp_hash=? AND s.otp_expires>unixepoch()))
    AND (SELECT COUNT(*) FROM sessions x WHERE x.share_id=s.id AND x.expires>unixepoch())<s.max_sessions`)
    .bind(hash,expires,id,expires,code).run()
  requireValue(result.meta.changes,409,'session_unavailable')
  writeCookie(c,id,value,Math.max(1,expires-now()))
  return c.json({ok:true})
})
async function session(c:Ctx,id:string) {
  const hash = await sessionHash(c,id)
  requireValue(hash,401,'session_required')
  const s = await c.env.DB.prepare(`SELECT s.recipient,s.mode,s.expires,s.max_plays,s.plays,s.allow_seek,x.expires AS session_expires
    FROM sessions x JOIN shares s ON s.id=x.share_id WHERE x.hash=? AND s.id=? AND x.expires>unixepoch() AND `+active)
    .bind(hash,id).first<Share & {session_expires:number}>()
  requireValue(s,401,'session_expired')
  return {hash,s}
}
const remaining = (max:number|null,used:number) => max===null ? null : Math.max(0,max-used)
rooms.get('/:id',async c=>{
  const id = c.req.param('id')
  const {hash,s} = await session(c,id)
  const {results} = await c.env.DB.prepare(`SELECT t.id,t.title,t.version,t.description,t.duration,t.peaks,g.id AS grantId
    FROM tracks t LEFT JOIN grants g ON g.session_hash=? AND g.share_id=t.share_id AND g.track_id=t.id
    WHERE t.share_id=? ORDER BY t.position`).bind(hash,id).all<{id:string,title:string,version:string,description:string,duration:number,peaks:string,grantId:string|null}>()
  return c.json({recipient:s.recipient,mode:s.mode,expiresAt:s.expires===null?null:iso(s.expires),maxPlays:s.max_plays,
    playsUsed:s.plays,remaining:remaining(s.max_plays,s.plays),allowSeek:!!s.allow_seek,sessionExpiresAt:iso(s.session_expires),
    tracks:results.map(t=>({...t,peaks:JSON.parse(t.peaks)}))})
})
rooms.post('/:id/logout',async c=>{
  const id = c.req.param('id')
  const hash = await sessionHash(c,id)
  if (hash) await c.env.DB.prepare('DELETE FROM sessions WHERE share_id=? AND hash=?').bind(id,hash).run()
  writeCookie(c,id,'',0)
  return c.json({ok:true})
})
rooms.post('/:id/tracks/:track/play',async c=>{
  const {id,track} = c.req.param()
  requireValue(uuid.test(track),404,'track_unavailable')
  const {hash} = await session(c,id)
  const b = await json(c)
  const replay = b.replayOf ?? null
  requireValue(replay===null || (typeof replay==='string' && uuid.test(replay)))
  const db = c.env.DB
  requireValue(await db.prepare('SELECT 1 FROM tracks WHERE id=? AND share_id=?').bind(track,id).first(),404,'track_unavailable')
  const grant = crypto.randomUUID()
  // The predicate, write, play counter and event triggers run in one SQLite statement.
  await db.prepare(`INSERT INTO grants(session_hash,share_id,track_id,id,started,previous_id)
    SELECT x.hash,s.id,t.id,?,unixepoch(),? FROM sessions x JOIN shares s ON s.id=x.share_id
    JOIN tracks t ON t.share_id=s.id WHERE x.hash=? AND s.id=? AND t.id=? AND x.expires>unixepoch() AND `+active+`
    AND (s.max_plays IS NULL OR s.plays<s.max_plays)
    AND (? IS NULL OR EXISTS(SELECT 1 FROM grants WHERE session_hash=x.hash AND track_id=t.id AND id=?))
    ON CONFLICT(session_hash,track_id) DO UPDATE SET id=excluded.id,previous_id=excluded.previous_id,started=excluded.started,last_segment=-1
    WHERE grants.id=excluded.previous_id`)
    .bind(grant,replay,hash,id,track,replay,replay).run()
  const current = await db.prepare(`SELECT g.id,g.previous_id,s.plays,s.max_plays,x.expires FROM grants g
    JOIN sessions x ON x.hash=g.session_hash JOIN shares s ON s.id=g.share_id WHERE g.session_hash=? AND s.id=? AND g.track_id=?
    AND x.expires>unixepoch() AND `+active).bind(hash,id,track).first<{id:string,previous_id:string|null,plays:number,max_plays:number|null,expires:number}>()
  requireValue(current,409,replay ? 'grant_unavailable':'play_limit')
  if (replay && current.previous_id!==replay) throwPlayError(current.id===replay)
  return c.json({grantId:current.id,manifest:'/api/rooms/'+id+'/stream/'+track+'/'+current.id+'/index.m3u8',
    remaining:remaining(current.max_plays,current.plays),expiresAt:iso(current.expires)})
})
function throwPlayError(limit:boolean): never {
  requireValue(false,409,limit?'play_limit':'grant_unavailable')
}
rooms.get('/:id/stream/:track/:grant/:name',async c=>{
  const {id,track,grant,name} = c.req.param()
  const match = /^seg(\d{5})\.ts$/.exec(name)
  requireValue(uuid.test(track) && uuid.test(grant) && (name==='index.m3u8' || match),404,'media_unavailable')
  const hash = await sessionHash(c,id)
  requireValue(hash,401,'session_required')
  const row = await c.env.DB.prepare(`SELECT s.allow_seek FROM grants g JOIN sessions x ON x.hash=g.session_hash
    JOIN shares s ON s.id=x.share_id JOIN objects o ON o.share_id=s.id AND o.track_id=g.track_id AND o.name=? AND o.ready=1
    WHERE g.id=? AND s.id=? AND g.share_id=s.id AND g.track_id=? AND g.session_hash=? AND x.expires>unixepoch() AND `+active)
    .bind(name,grant,id,track,hash).first<{allow_seek:number}>()
  requireValue(row,403,'media_unavailable')
  if (match && !row.allow_seek) {
    const index = Number(match[1])
    const result = await c.env.DB.prepare('UPDATE grants SET last_segment=MAX(last_segment,?) WHERE id=? AND last_segment+1>=?').bind(index,grant,index).run()
    requireValue(result.meta.changes,403,'seek_disabled')
  }
  await operation(c.env)
  const object = await c.env.AUDIO.get(objectKey(id,track,name))
  requireValue(object,404,'media_unavailable')
  return new Response(object.body,{headers:{'Content-Type':match?'video/mp2t':'application/vnd.apple.mpegurl','Content-Length':String(object.size)}})
})
