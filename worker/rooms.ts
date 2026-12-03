import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { active, artworkNames, config, equalSecrets, Fault, integer, inviteCodePattern, isLocal, iso, json, mac, matchesRequestOrigin, now, publicAliasPattern, requireValue, secretPattern, streamOperation, throttle, token, uuid } from './shared'
import type { App, Ctx, Data } from './shared'
import { objectKey } from './admin'
import { googleAuthorization, googleCallbackPath, googleConfig, googleIdentity } from './google'
import { recordAccess, recordSessionNetwork, recordSignal } from './activity'
import type { AccessMethod } from './activity'

export const rooms = new Hono<App>()
rooms.get(googleCallbackPath,finishGoogle)
rooms.post('/resolve',async c=>{
  requireValue(await matchesRequestOrigin(c),403,'origin_rejected')
  await throttle(c.env,'resolve:'+await inviteRateScope(c),30,600)
  const code = normalizeInviteCode((await json(c,1024)).code)
  requireValue(code,404,'share_unavailable')
  const share = await c.env.DB.prepare(`SELECT COALESCE(public_alias,id) AS room FROM shares s WHERE invite_code_hash=? AND ${active}`)
    .bind(await mac(c.env,'invite-code',code)).first<{room:string}>()
  requireValue(share,404,'share_unavailable')
  return c.json({id:share.room})
})
rooms.use('/:id/*', async (c,next) => {
  const ref = c.req.param('id')
  const alias = publicAliasPattern.test(ref)
  requireValue(alias || uuid.test(ref),404,'share_unavailable')
  if (c.req.method!=='GET') {
    requireValue(await matchesRequestOrigin(c),403,'origin_rejected')
  }
  const share = alias ? await c.env.DB.prepare('SELECT id FROM shares WHERE public_alias=?').bind(ref).first<{id:string}>() : null
  c.set('roomId',share?.id ?? ref)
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
type Share = { id:string,mode:'link'|'code'|'email'|'google',recipient:string,email:string|null,code_hash:string|null,
  expires:number|null,max_plays:number|null,plays:number,allow_seek:number,session_minutes:number,
  state:'draft'|'active'|'revoked'|'deleting',token_hash:string,google_subject_hash:string|null }
function liveShare(share:Pick<Share,'state'|'expires'>|null,detailed=false) {
  requireValue(share,404,'share_unavailable')
  if (detailed) requireValue(share.state!=='revoked',410,'share_revoked')
  requireValue(share.state==='active',404,'share_unavailable')
  const available = share.expires===null || share.expires>now()
  requireValue(available,detailed?410:404,detailed?'share_expired':'share_unavailable')
}
function inviteRateScope(c:Ctx) {
  const ip = c.req.header('CF-Connecting-IP') || 'local'
  return mac(c.env,'rate:'+new Date().toISOString().slice(0,10),ip)
}
function normalizeInviteCode(value:unknown) {
  if (typeof value!=='string' || value.length>64) return null
  const code = value.toUpperCase().replace(/[\s-]/g,'')
  return inviteCodePattern.test(code) ? code : null
}
async function invitation(c:Ctx,id:string,body:Data,detailed=false) {
  await throttle(c.env,'ip:'+await inviteRateScope(c),120,600)
  const supplied = body.token
  const link = typeof supplied==='string' && secretPattern.test(supplied) ? supplied : null
  const credential = link ?? normalizeInviteCode(supplied)
  requireValue(credential,404,'share_unavailable')
  const hash = await mac(c.env,link ? 'invite:'+id : 'invite-code',credential)
  const column = link ? 'token_hash' : 'invite_code_hash'
  const share = await c.env.DB.prepare(`SELECT * FROM shares WHERE id=? AND ${column}=?`).bind(id,hash).first<Share>()
  requireValue(share,404,'share_unavailable')
  liveShare(share,detailed)
  const method:AccessMethod = link ? 'link' : 'invite_code'
  return {share,method}
}
rooms.post('/:id/inspect',async c=>{
  const {share:s,method} = await invitation(c,c.var.roomId,await json(c),true)
  await recordAccess(c,s.id,method,s.expires)
  return c.json({mode:s.mode,recipient:s.recipient,expiresAt:s.expires===null?null:iso(s.expires),
    maxPlays:s.max_plays,remaining:remaining(s.max_plays,s.plays),allowSeek:!!s.allow_seek})
})

const googleIntentLifetime = 600
const googleCookie = (state:string) => '__Host-ow_google_'+state.slice(0,32)
function writeGoogleCookie(c:Ctx,state:string,value:string,maxAge:number) {
  setCookie(c,googleCookie(state),value,{httpOnly:true,secure:true,sameSite:'Lax',path:'/',maxAge})
}
rooms.post('/:id/google/start',async c=>{
  const id = c.var.roomId
  const {share,method} = await invitation(c,id,await json(c),true)
  requireValue(share.mode==='google',400,'google_not_available')
  const cfg = googleConfig(c)
  await throttle(c.env,'google:'+id,12,googleIntentLifetime)
  const state = token(), browser = token(), nonce = token(), verifier = token()
  const [stateHash,browserHash,nonceHash,url] = await Promise.all([
    mac(c.env,'google-state',state), mac(c.env,'google-browser',browser), mac(c.env,'google-nonce',nonce),
    googleAuthorization(cfg,state,nonce,verifier),
  ])
  const ref = c.req.param('id')
  await c.env.DB.prepare(`INSERT INTO google_intents(state_hash,share_id,invite_hash,browser_hash,nonce_hash,verifier,expires,room_alias,access_method)
    VALUES(?,?,?,?,?,?,unixepoch()+?,?,?)`)
    .bind(stateHash,id,share.token_hash,browserHash,nonceHash,verifier,googleIntentLifetime,ref===id ? null : ref,method).run()
  writeGoogleCookie(c,state,browser,googleIntentLifetime)
  return c.json({url})
})
async function finishGoogle(c:Ctx) {
  const invalid = () => c.redirect('/?auth=google_invalid',303)
  const state = c.req.query('state') || ''
  if (!secretPattern.test(state)) return invalid()
  const browser = getCookie(c,googleCookie(state)) || ''
  if (!secretPattern.test(browser)) return invalid()
  writeGoogleCookie(c,state,'',0)
  const db = c.env.DB
  let roomPath = '/'
  let eventTarget:{id:string,method:AccessMethod|null}|null = null
  try {
    const [stateHash,browserHash] = await Promise.all([mac(c.env,'google-state',state),mac(c.env,'google-browser',browser)])
    const intent = await db.prepare(`DELETE FROM google_intents WHERE state_hash=? AND browser_hash=? AND expires>unixepoch()
      RETURNING share_id,invite_hash,nonce_hash,verifier,room_alias,access_method`).bind(stateHash,browserHash)
      .first<{share_id:string,invite_hash:string,nonce_hash:string,verifier:string,room_alias:string|null,access_method:AccessMethod|null}>()
    if (!intent || !uuid.test(intent.share_id)) return invalid()
    roomPath = '/listen/'+(intent.room_alias ?? intent.share_id)
    const share = await db.prepare("SELECT * FROM shares WHERE id=? AND token_hash=? AND mode='google'")
      .bind(intent.share_id,intent.invite_hash).first<Share>()
    requireValue(share,404,'share_unavailable')
    liveShare(share,true)
    eventTarget = {id:share.id,method:intent.access_method}
    const code = c.req.query('code'), error = c.req.query('error')
    requireValue(error!=='access_denied' || code,403,'google_cancelled')
    requireValue(!error && code && code.length<=2048,403,'google_invalid')
    const identity = await googleIdentity(googleConfig(c),code,intent.verifier)
    requireValue(secretPattern.test(identity.nonce) &&
      await equalSecrets(intent.nonce_hash,await mac(c.env,'google-nonce',identity.nonce)),403,'google_invalid')
    const email = typeof identity.email==='string' ? identity.email.toLowerCase() : ''
    const hosted = typeof identity.hostedDomain==='string' && identity.hostedDomain.length>0
    requireValue(identity.verified===true && (email.endsWith('@gmail.com') || hosted) &&
      email===share.email?.toLowerCase(),403,'email_unauthorized')
    const subject = await mac(c.env,'google-sub:'+share.id,identity.subject)
    await openSession(c,share,intent.access_method,'',subject)
    return c.redirect(roomPath,303)
  } catch (error) {
    const reason = roomPath!=='/' && error instanceof Fault ? error.reason : 'google_unavailable'
    if (eventTarget && reason==='email_unauthorized') {
      await recordSignal(c,eventTarget.id,'repeated_invalid_credentials',eventTarget.method,'google')
    }
    return c.redirect(roomPath+'?auth='+encodeURIComponent(reason),303)
  }
}

function emailCode() {
  // Rejection sampling gives all eight-digit codes equal probability.
  let n: number
  do { n = crypto.getRandomValues(new Uint32Array(1))[0] } while (n>=4200000000)
  return String(n%100000000).padStart(8,'0')
}
rooms.post('/:id/email',async c=>{
  const id = c.var.roomId
  const {share:s} = await invitation(c,id,await json(c))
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
  const id = c.var.roomId
  const body = await json(c)
  const {share:s,method} = await invitation(c,id,body)
  const db = c.env.DB
  const prior = await sessionHash(c,id)
  if (prior && await db.prepare('SELECT 1 FROM sessions WHERE hash=? AND share_id=? AND expires>unixepoch()').bind(prior,id).first()) return c.json({ok:true})
  requireValue(s.mode!=='google',403,'google_required')
  if (s.mode!=='link') await throttle(c.env,'unlock:'+id,10,600)
  const submitted = typeof body.code==='string' && body.code.length<=128 ? body.code : ''
  let code = ''
  if (s.mode==='code') {
    code=await mac(c.env,'code:'+id,submitted)
    const valid = s.code_hash && await equalSecrets(code,s.code_hash)
    if (!valid) await recordSignal(c,id,'repeated_invalid_credentials',method,'fixed')
    requireValue(valid,403,'invalid_code')
  }
  if (s.mode==='email') {
    code=await mac(c.env,'otp:'+id,submitted)
    const otp = await db.prepare(`SELECT otp_hash=? AND otp_expires>unixepoch() AS valid,
      otp_hash IS NOT NULL AND otp_expires>unixepoch() AS pending FROM shares WHERE id=?`)
      .bind(code,id).first<{valid:number|null,pending:number|null}>()
    if (otp?.pending && !otp.valid) await recordSignal(c,id,'repeated_invalid_credentials',method,'otp')
    requireValue(otp?.valid,403,'invalid_code')
  }
  await openSession(c,s,method,code)
  return c.json({ok:true})
})
async function openSession(c:Ctx,s:Share,method:AccessMethod|null,code:string,subject:string|null=null) {
  const value = token()
  const hash = await mac(c.env,'session:'+s.id,value)
  const expires = Math.min(now()+s.session_minutes*60,s.expires ?? Number.MAX_SAFE_INTEGER)
  const db = c.env.DB
  const auditId = crypto.randomUUID()
  const result = await db.prepare(`INSERT INTO sessions(hash,share_id,expires,google_subject_hash,access_method,audit_id)
    SELECT ?,s.id,?,?,?,? FROM shares s WHERE s.id=? AND s.token_hash=? AND `+active+` AND ?>unixepoch()
    AND (s.mode<>'email' OR (s.otp_hash=? AND s.otp_expires>unixepoch()))
    AND ((s.mode<>'google' AND ? IS NULL) OR
      (s.mode='google' AND ? IS NOT NULL AND (s.google_subject_hash IS NULL OR s.google_subject_hash=?)))
    AND (SELECT COUNT(*) FROM sessions x WHERE x.share_id=s.id AND x.expires>unixepoch())<s.max_sessions`)
    .bind(hash,expires,subject,method,auditId,s.id,s.token_hash,expires,code,subject,subject,subject).run()
  if (!result.meta.changes && subject) {
    const current = await db.prepare('SELECT state,expires,google_subject_hash FROM shares WHERE id=? AND token_hash=?')
      .bind(s.id,s.token_hash).first<Share>()
    liveShare(current,true)
    requireValue(!current?.google_subject_hash || current.google_subject_hash===subject,403,'email_unauthorized')
  }
  if (!result.meta.changes) {
    const limit = await db.prepare(`SELECT 1 FROM shares s WHERE s.id=? AND `+active+`
      AND (SELECT COUNT(*) FROM sessions WHERE share_id=s.id AND expires>unixepoch())>=s.max_sessions`)
      .bind(s.id).first().catch(()=>null)
    const login = s.mode==='code' ? 'fixed' : s.mode==='email' ? 'otp' : s.mode==='google' ? 'google' : null
    if (limit) await recordSignal(c,s.id,'session_limit',method,login)
  }
  requireValue(result.meta.changes,409,'session_unavailable')
  writeCookie(c,s.id,value,Math.max(1,expires-now()))
  await recordSessionNetwork(c,auditId)
}
async function session(c:Ctx,id:string) {
  const hash = await sessionHash(c,id)
  requireValue(hash,401,'session_required')
  const s = await c.env.DB.prepare(`SELECT s.recipient,s.mode,s.state,s.expires,s.max_plays,s.plays,s.allow_seek,x.expires AS session_expires
    FROM sessions x JOIN shares s ON s.id=x.share_id WHERE x.hash=? AND s.id=?`)
    .bind(hash,id).first<Share & {session_expires:number}>()
  requireValue(s,401,'session_expired')
  requireValue(s.state!=='revoked',401,'share_revoked')
  requireValue(s.expires===null || s.expires>now(),401,'share_expired')
  requireValue(s.state==='active' && s.session_expires>now(),401,'session_expired')
  return {hash,s}
}
const remaining = (max:number|null,used:number) => max===null ? null : Math.max(0,max-used)
rooms.get('/:id',async c=>{
  const id = c.var.roomId
  const {hash,s} = await session(c,id)
  const {results} = await c.env.DB.prepare(`SELECT t.id,t.title,t.version,t.description,t.duration,t.peaks,g.id AS grantId
    FROM tracks t LEFT JOIN grants g ON g.session_hash=? AND g.share_id=t.share_id AND g.track_id=t.id
    WHERE t.share_id=? ORDER BY t.position`).bind(hash,id).all<{id:string,title:string,version:string,description:string,duration:number,peaks:string,grantId:string|null}>()
  const artwork = await c.env.DB.prepare(`SELECT track_id,name FROM objects
    WHERE share_id=? AND ready=1 AND name IN ('cover.webp','playlist.webp')`)
    .bind(id).all<{track_id:string,name:string}>()
  const artworkPath = (track:string,name:string) => '/api/rooms/'+c.req.param('id')+'/artwork/'+track+'/'+name
  const playlist = artwork.results.find(item=>item.name==='playlist.webp')
  const covers = new Set(artwork.results.filter(item=>item.name==='cover.webp').map(item=>item.track_id))
  return c.json({recipient:s.recipient,mode:s.mode,expiresAt:s.expires===null?null:iso(s.expires),maxPlays:s.max_plays,
    playsUsed:s.plays,remaining:remaining(s.max_plays,s.plays),allowSeek:!!s.allow_seek,sessionExpiresAt:iso(s.session_expires),
    cover:playlist ? artworkPath(playlist.track_id,playlist.name) : null,
    tracks:results.map(t=>({...t,peaks:JSON.parse(t.peaks),cover:covers.has(t.id) ? artworkPath(t.id,'cover.webp') : null}))})
})
rooms.get('/:id/artwork/:track/:name',async c=>{
  const {track,name} = c.req.param()
  const id = c.var.roomId
  requireValue(uuid.test(track) && artworkNames.has(name),404,'not_found')
  await session(c,id)
  const exists = await c.env.DB.prepare('SELECT 1 FROM objects WHERE share_id=? AND track_id=? AND name=? AND ready=1')
    .bind(id,track,name).first()
  requireValue(exists,404,'not_found')
  await streamOperation(c.env,id)
  const object = await c.env.AUDIO.get(objectKey(id,track,name))
  requireValue(object,404,'not_found')
  return new Response(object.body,{headers:{'Content-Type':'image/webp'}})
})
rooms.post('/:id/logout',async c=>{
  const id = c.var.roomId
  const hash = await sessionHash(c,id)
  if (hash) {
    const db = c.env.DB
    const removed = await db.prepare('DELETE FROM sessions WHERE share_id=? AND hash=? RETURNING access_method,expires')
      .bind(id,hash).first<{access_method:AccessMethod|null,expires:number}>()
    if (removed && removed.expires>now()) {
      await db.prepare(`INSERT INTO events(share_id,kind,at,access_method,expires_at,share_expires_at)
        SELECT id,'session_closed',unixepoch(),?,?,expires FROM shares WHERE id=?`)
        .bind(removed.access_method,removed.expires,id).run().catch(()=>{})
    }
  }
  writeCookie(c,id,'',0)
  return c.json({ok:true})
})
rooms.post('/:id/tracks/:track/play',async c=>{
  const {track} = c.req.param()
  const id = c.var.roomId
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
    ON CONFLICT(session_hash,track_id) DO UPDATE SET id=excluded.id,previous_id=excluded.previous_id,
      started=excluded.started,last_segment=-1,audit_seconds=0
    WHERE grants.id=excluded.previous_id`)
    .bind(grant,replay,hash,id,track,replay,replay).run()
  const current = await db.prepare(`SELECT g.id,g.previous_id,s.plays,s.max_plays,x.expires FROM grants g
    JOIN sessions x ON x.hash=g.session_hash JOIN shares s ON s.id=g.share_id WHERE g.session_hash=? AND s.id=? AND g.track_id=?
    AND x.expires>unixepoch() AND `+active).bind(hash,id,track).first<{id:string,previous_id:string|null,plays:number,max_plays:number|null,expires:number}>()
  requireValue(current,409,replay ? 'grant_unavailable':'play_limit')
  if (replay && current.previous_id!==replay) throwPlayError(current.id===replay)
  return c.json({grantId:current.id,manifest:'/api/rooms/'+c.req.param('id')+'/stream/'+track+'/'+current.id+'/index.m3u8',
    remaining:remaining(current.max_plays,current.plays),expiresAt:iso(current.expires)})
})
function throwPlayError(limit:boolean): never {
  requireValue(false,409,limit?'play_limit':'grant_unavailable')
}
rooms.post('/:id/tracks/:track/activity',async c=>{
  if (c.req.header('X-OpenWaves-Playback-Metrics')!=='enabled') return c.json({ok:true})
  const {track} = c.req.param()
  const id = c.var.roomId
  requireValue(uuid.test(track),404,'track_unavailable')
  const {hash} = await session(c,id)
  const {action,grantId,listenedSeconds} = await json(c,512)
  requireValue(typeof grantId==='string' && uuid.test(grantId))
  requireValue(action==='play_click' || action==='pause_click' || action==='progress')
  const seconds = integer(listenedSeconds===undefined ? 0 : listenedSeconds,0,30)
  requireValue(action!=='play_click' || seconds===0)
  if (action==='progress' && !seconds) return c.json({ok:true})
  try {
    await throttle(c.env,'audit-activity:'+hash,60,60)
    // Use the grant's cumulative allowance so simultaneous reports share the same server time.
    // Rounding up by at most one second accommodates the player's whole-second reports.
    await c.env.DB.prepare(`UPDATE grants SET audit_seconds=audit_seconds+sample.delta,audit_delta=sample.delta,audit_action=?
      FROM (SELECT g.id,MAX(0,MIN(?,unixepoch()-g.started+1-g.audit_seconds,
        ceil(t.duration)-g.audit_seconds)) AS delta
        FROM grants g JOIN tracks t ON t.share_id=g.share_id AND t.id=g.track_id
        JOIN sessions x ON x.hash=g.session_hash JOIN shares s ON s.id=g.share_id
        WHERE g.id=? AND g.track_id=? AND g.share_id=? AND g.session_hash=?
        AND x.expires>unixepoch() AND `+active+`) sample
      WHERE grants.id=sample.id AND (sample.delta>0 OR ?<>'progress')`)
      .bind(action,seconds,grantId,track,id,hash,action).run()
  } catch { /* Loss of telemetry does not affect playback. */ }
  return c.json({ok:true})
})
rooms.get('/:id/stream/:track/:grant/:name',async c=>{
  const {track,grant,name} = c.req.param()
  const id = c.var.roomId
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
  await streamOperation(c.env,id)
  const object = await c.env.AUDIO.get(objectKey(id,track,name))
  requireValue(object,404,'media_unavailable')
  return new Response(object.body,{headers:{'Content-Type':match?'video/mp2t':'application/vnd.apple.mpegurl','Content-Length':String(object.size)}})
})
