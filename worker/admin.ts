import { Hono } from 'hono'
import { artworkNames, auditIpRetention, bounded, brandingKey, budgets, cleanup, digest, equalSecrets, Fault, hasPublicHost, hex, integer, inviteCodePattern, isLocal, isWebp, iso, json, mac, maxArtwork, now, operation, plain, requireValue, secretPattern, str, token, uuid } from './shared'
import type { App, Ctx } from './shared'

export const admin = new Hono<App>()
admin.use('*', async (c,next) => {
  requireValue(!c.req.header('X-OpenWaves-Tunnel-Proof') && !hasPublicHost(c),404,'not_found')
  const credential = c.req.header('Authorization') || ''
  requireValue(c.env.ADMIN_TOKEN?.length >= 32 && credential.length <= 1024 &&
    await equalSecrets(credential,'Bearer '+c.env.ADMIN_TOKEN),401,'admin_required')
  await next()
})

function trackSpec(raw: unknown) {
  const t = plain(raw)
  const id = str(t.id,36)
  const watermark = str(t.watermark,32)
  requireValue(uuid.test(id) && /^[a-f0-9]{32}$/.test(watermark))
  requireValue(Array.isArray(t.peaks) && t.peaks.length >= 1 && t.peaks.length <= 4096 &&
    t.peaks.every(p => typeof p === 'number' && Number.isFinite(p) && Math.abs(p) <= 1))
  requireValue(typeof t.duration === 'number' && t.duration > 0 && t.duration <= 86400)
  return { id, title:str(t.title,200), version:str(t.version,80), description:str(t.description ?? '',2000,0),
    duration:t.duration, peaks:t.peaks, watermark, segments:integer(t.segments,1,20000) }
}
async function inviteCodeHash(c:Ctx,value:unknown) {
  const code = str(value,16,16)
  requireValue(inviteCodePattern.test(code))
  return mac(c.env,'invite-code',code)
}
async function registerInviteCode(c:Ctx,id:string,tokenHash:string,codeHash:string) {
  const db = c.env.DB
  const result = await db.prepare(`UPDATE shares SET invite_code_hash=? WHERE id=? AND token_hash=?
    AND state IN ('draft','active') AND invite_code_hash IS NULL
    AND NOT EXISTS(SELECT 1 FROM shares WHERE invite_code_hash=?)`)
    .bind(codeHash,id,tokenHash,codeHash).run()
  if (!result.meta.changes) {
    requireValue(await db.prepare(`SELECT 1 FROM shares WHERE id=? AND token_hash=? AND invite_code_hash=?
      AND state IN ('draft','active')`).bind(id,tokenHash,codeHash).first(),409,'share_conflict')
  }
}
async function ensurePublicAlias(c:Ctx,id:string,tokenHash:string) {
  const db = c.env.DB
  const share = await db.prepare(`SELECT s.public_alias, t.title FROM shares s
    JOIN tracks t ON t.share_id=s.id AND t.position=0
    WHERE s.id=? AND s.token_hash=? AND s.state IN ('draft','active')`)
    .bind(id,tokenHash).first<{public_alias:string|null,title:string}>()
  requireValue(share,409,'share_conflict')
  if (share.public_alias) return share.public_alias
  const slug = share.title.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,64).replace(/-+$/g,'') || 'faixa'
  for (let attempt=0; attempt<8; attempt++) {
    const alias = slug+'-'+hex(crypto.getRandomValues(new Uint8Array(3)))
    const result = await db.prepare(`UPDATE shares SET public_alias=?
      WHERE id=? AND token_hash=? AND state IN ('draft','active') AND public_alias IS NULL
      AND NOT EXISTS(SELECT 1 FROM shares WHERE public_alias=?)`)
      .bind(alias,id,tokenHash,alias).run()
    if (result.meta.changes) return alias
    const current = await db.prepare(`SELECT public_alias FROM shares
      WHERE id=? AND token_hash=? AND state IN ('draft','active')`)
      .bind(id,tokenHash).first<{public_alias:string|null}>()
    requireValue(current,409,'share_conflict')
    if (current.public_alias) return current.public_alias
  }
  throw new Fault(503,'share_unavailable')
}
admin.post('/shares/:id/invite-code',async c => {
  const id = c.req.param('id')
  const body = await json(c)
  const invite = str(body.token,64,64)
  requireValue(uuid.test(id) && secretPattern.test(invite))
  const tokenHash = await mac(c.env,'invite:'+id,invite)
  await registerInviteCode(c,id,tokenHash,await inviteCodeHash(c,body.inviteCode))
  return c.json({registered:true,publicAlias:await ensurePublicAlias(c,id,tokenHash)})
})
admin.post('/shares',async c => {
  const b = await json(c,512*1024)
  const id = str(b.id,36)
  const invite = str(b.token ?? token(),64)
  const recipient = str(b.recipient,200)
  const mode = str(b.mode,8)
  requireValue(uuid.test(id) && secretPattern.test(invite) && ['link','email','code','google'].includes(mode))
  const email = mode === 'email' || mode === 'google' ? str(b.email,254) : null
  requireValue(!email || /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email))
  const codeHash = mode === 'code' ? await mac(c.env,'code:'+id,str(b.code,128,6)) : null
  let expires: number | null = null
  if (b.expiresAt != null) {
    const value = str(b.expiresAt,40)
    requireValue(/T.*(?:Z|[+-]\d\d:\d\d)$/.test(value))
    expires = Math.floor(Date.parse(value)/1000)
    requireValue(Number.isFinite(expires))
  }
  const maxPlays = b.maxPlays == null ? null : integer(b.maxPlays,1,1000000)
  const maxSessions = integer(b.maxSessions ?? 1,1,100)
  const minutes = integer(b.sessionMinutes ?? 60,1,1440)
  const seek = b.allowSeek ?? true
  requireValue(typeof seek==='boolean' && Array.isArray(b.tracks) && b.tracks.length>=1 && b.tracks.length<=32)
  const tracks = b.tracks.map(trackSpec)
  requireValue(new Set(tracks.map(t=>t.id)).size===tracks.length && new Set(tracks.map(t=>t.watermark)).size===tracks.length)
  const tokenHash = await mac(c.env,'invite:'+id,invite)
  const lookupHash = b.inviteCode == null ? null : await inviteCodeHash(c,b.inviteCode)
  const spec = await mac(c.env,'spec',JSON.stringify([id,recipient,mode,email,codeHash,tokenHash,expires,maxPlays,maxSessions,minutes,seek,tracks]))
  const db = c.env.DB
  const existing = () => db.prepare('SELECT spec_hash,state,invite_code_hash FROM shares WHERE id=?').bind(id)
    .first<{spec_hash:string,state:string,invite_code_hash:string|null}>()
  const old = await existing()
  if (old) {
    requireValue(old.spec_hash===spec && ['draft','active'].includes(old.state),409,'share_conflict')
    if (lookupHash && old.invite_code_hash!==lookupHash) await registerInviteCode(c,id,tokenHash,lookupHash)
    return c.json({id,token:invite,publicAlias:await ensurePublicAlias(c,id,tokenHash)})
  }
  const {storageLimit,operationLimit,month} = budgets(c.env)
  const insert = db.prepare(`INSERT INTO shares(id,recipient,mode,email,code_hash,token_hash,invite_code_hash,spec_hash,created,expires,max_plays,max_sessions,session_minutes,allow_seek)
    SELECT ?,?,?,?,?,?,?,?,unixepoch(),?,?,?,?,? WHERE (SELECT bytes FROM storage_usage WHERE id=1) < ?
    AND COALESCE((SELECT count FROM operations WHERE month=?),0) < ? ON CONFLICT(id) DO NOTHING`)
    .bind(id,recipient,mode,email,codeHash,tokenHash,lookupHash,spec,expires,maxPlays,maxSessions,minutes,Number(seek),storageLimit,month,operationLimit)
  try {
    await db.batch([insert,...tracks.map((t,i)=>db.prepare(`INSERT INTO tracks(share_id,id,position,title,version,description,duration,peaks,watermark,segments)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shares WHERE id=? AND spec_hash=? AND state='draft')
      ON CONFLICT(share_id,id) DO NOTHING`).bind(id,t.id,i,t.title,t.version,t.description,t.duration,JSON.stringify(t.peaks),t.watermark,t.segments,id,spec))])
  } catch (e) {
    if (String(e).includes('shares.invite_code_hash')) throw new Fault(409,'share_conflict')
    if (String(e).includes('UNIQUE constraint')) throw new Fault(409,'watermark_conflict')
    throw e
  }
  const created = await existing()
  requireValue(created,503,'publication_budget_reached')
  requireValue(created.spec_hash===spec,409,'share_conflict')
  if (lookupHash && created.invite_code_hash!==lookupHash) await registerInviteCode(c,id,tokenHash,lookupHash)
  return c.json({id,token:invite,publicAlias:await ensurePublicAlias(c,id,tokenHash)},201)
})

function validateManifest(bytes: Uint8Array, count: number) {
  const lines = new TextDecoder().decode(bytes).trim().split(/\r?\n/)
  requireValue(lines[0]==='#EXTM3U' && lines.at(-1)==='#EXT-X-ENDLIST',400,'invalid_manifest')
  const allowed = /^(?:#EXTM3U|#EXT-X-ENDLIST|#EXT-X-INDEPENDENT-SEGMENTS|#EXT-X-VERSION:\d+|#EXT-X-TARGETDURATION:\d+|#EXT-X-MEDIA-SEQUENCE:0|#EXT-X-PLAYLIST-TYPE:VOD|#EXTINF:\d+(?:\.\d+)?,)$/
  let index = 0
  for (const line of lines) {
    if (allowed.test(line)) continue
    requireValue(line==='seg'+String(index).padStart(5,'0')+'.ts',400,'invalid_manifest')
    index++
  }
  requireValue(index===count,400,'invalid_manifest')
}
export const objectKey = (share:string,track:string,name:string) => 'marked/'+share+'/'+track+'/'+name

admin.put('/branding',async c => {
  const bytes = await bounded(c,maxArtwork)
  requireValue(isWebp(bytes),400,'invalid_artwork')
  await operation(c.env)
  await c.env.AUDIO.put(brandingKey,bytes)
  return c.json({saved:true})
})
admin.delete('/branding',async c => {
  await c.env.AUDIO.delete(brandingKey)
  return c.json({deleted:true})
})

admin.post('/shares/:id/ready',async c => {
  const {id} = c.req.param()
  const {objects} = await json(c, 48*1024)
  requireValue(uuid.test(id) && Array.isArray(objects) && objects.length > 0 && objects.length <= 200)
  const entries = objects.map(raw => {
    requireValue(Array.isArray(raw) && raw.length === 3)
    const [track,name,hash] = raw.map(value => str(value,64))
    requireValue(uuid.test(track) && (/^(index\.m3u8|seg\d{5}\.ts)$/.test(name) || artworkNames.has(name)) &&
      /^[a-f0-9]{64}$/.test(hash))
    return [track,name,hash]
  })
  const rows = await c.env.DB.prepare(`SELECT CAST(w.key AS INTEGER) AS position
    FROM json_each(?) w JOIN objects o ON o.share_id=? AND o.track_id=json_extract(w.value,'$[0]')
    AND o.name=json_extract(w.value,'$[1]') AND o.digest=json_extract(w.value,'$[2]')
    JOIN shares s ON s.id=o.share_id WHERE o.ready=1 AND s.state IN ('draft','active')`)
    .bind(JSON.stringify(entries),id).all<{position:number}>()
  return c.json({ready:rows.results.map(row=>row.position)})
})

admin.put('/shares/:id/tracks/:track/objects/:name',async c => {
  const {id,track,name} = c.req.param()
  const match = /^seg(\d{5})\.ts$/.exec(name)
  const artwork = artworkNames.has(name)
  requireValue(uuid.test(id) && uuid.test(track) && (name==='index.m3u8' || match || artwork))
  const db = c.env.DB
  const spec = await db.prepare('SELECT t.segments,s.state FROM tracks t JOIN shares s ON s.id=t.share_id WHERE s.id=? AND t.id=?')
    .bind(id,track).first<{segments:number,state:string}>()
  requireValue(spec && ['active','draft'].includes(spec.state),404,'share_unavailable')
  requireValue(!match || Number(match[1])<spec.segments)
  const bytes = await bounded(c,artwork ? maxArtwork : name==='index.m3u8' ? 1024*1024 : 4*1024*1024)
  requireValue(bytes.byteLength>0)
  if (artwork) requireValue(isWebp(bytes),400,'invalid_artwork')
  if (name==='index.m3u8') validateManifest(bytes,spec.segments)
  const hash = await digest(bytes)
  const lookup = () => db.prepare('SELECT digest,ready,lease FROM objects WHERE share_id=? AND track_id=? AND name=?')
    .bind(id,track,name).first<{digest:string,ready:number,lease:string|null}>()
  const previous = await lookup()
  requireValue(!previous || previous.digest===hash,409,'object_conflict')
  if (previous?.ready) return c.json({ready:true})
  requireValue(spec.state==='draft',409,'share_conflict')
  const lease = crypto.randomUUID()
  await operation(c.env)
  const {storageLimit} = budgets(c.env)
  await db.prepare(`INSERT INTO objects(share_id,track_id,name,size,digest,lease,lease_until)
    SELECT ?,?,?,?,?,?,unixepoch()+120 WHERE EXISTS(SELECT 1 FROM shares WHERE id=? AND state='draft')
    AND ((SELECT bytes FROM storage_usage WHERE id=1)+?<=? OR EXISTS(SELECT 1 FROM objects WHERE share_id=? AND track_id=? AND name=?))
    ON CONFLICT(share_id,track_id,name) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
    WHERE objects.ready=0 AND objects.digest=excluded.digest AND (objects.lease IS NULL OR objects.lease_until<unixepoch())`)
    .bind(id,track,name,bytes.length,hash,lease,id,bytes.length,storageLimit,id,track,name).run()
  const reservation = await lookup()
  requireValue(reservation,503,'storage_budget_reached')
  requireValue(reservation.digest===hash,409,'object_conflict')
  if (reservation.ready) return c.json({ready:true})
  requireValue(reservation.lease===lease,409,'upload_in_progress')
  try {
    await c.env.AUDIO.put(objectKey(id,track,name),bytes)
    const result = await db.prepare('UPDATE objects SET ready=1,lease=NULL,lease_until=NULL WHERE share_id=? AND track_id=? AND name=? AND lease=?')
      .bind(id,track,name,lease).run()
    requireValue(result.meta.changes,409,'lease_expired')
  } catch (error) {
    await db.prepare('UPDATE objects SET lease=NULL,lease_until=NULL WHERE share_id=? AND track_id=? AND name=? AND lease=?')
      .bind(id,track,name,lease).run()
    throw error
  }
  return c.json({ready:true},201)
})

admin.post('/shares/:id/publish',async c => {
  const id = c.req.param('id')
  const {month,operationLimit,storageLimit} = budgets(c.env)
  const state = await c.env.DB.prepare('SELECT state FROM shares WHERE id=?').bind(id).first<string>('state')
  if (state==='active') return c.json({published:true})
  requireValue(state==='draft',404,'share_unavailable')
  const budget = await usage(c)
  requireValue(budget.operations<operationLimit && budget.storedBytes<=storageLimit,503,'publication_budget_reached')
  const result = await c.env.DB.prepare(`UPDATE shares SET state='active' WHERE id=? AND state='draft' AND
    (SELECT bytes FROM storage_usage WHERE id=1)<=? AND COALESCE((SELECT count FROM operations WHERE month=?),0)<?
    AND NOT EXISTS(SELECT 1 FROM tracks t WHERE t.share_id=shares.id AND
    t.segments+1<>(SELECT COUNT(*) FROM objects o WHERE o.share_id=t.share_id AND o.track_id=t.id AND o.ready=1
      AND o.name NOT IN ('cover.webp','playlist.webp')))`)
    .bind(id,storageLimit,month,operationLimit).run()
  if (!result.meta.changes) {
    requireValue(await c.env.DB.prepare("SELECT 1 FROM shares WHERE id=? AND state='active'").bind(id).first(),409,'publication_incomplete')
  }
  return c.json({published:true})
})
admin.post('/shares/:id/revoke',async c => {
  const r = await c.env.DB.prepare("UPDATE shares SET state='revoked' WHERE id=? AND state<>'deleting'").bind(c.req.param('id')).run()
  requireValue(r.meta.changes,404,'share_unavailable')
  return c.json({revoked:true})
})
admin.delete('/shares/:id',async c => {
  const id = c.req.param('id')
  const db = c.env.DB
  await db.prepare("UPDATE shares SET state='deleting' WHERE id=?").bind(id).run()
  requireValue(!await db.prepare('SELECT 1 FROM objects WHERE share_id=? AND lease_until>=unixepoch()').bind(id).first(),409,'upload_in_progress')
  // Bound each request to one R2 delete and two D1 mutations, including large playlists.
  const page = await db.prepare('SELECT track_id,name FROM objects WHERE share_id=? ORDER BY track_id,name LIMIT 100').bind(id)
    .all<{track_id:string,name:string}>()
  if (page.results.length) {
    await c.env.AUDIO.delete(page.results.map(o=>objectKey(id,o.track_id,o.name)))
    await db.prepare("DELETE FROM objects WHERE share_id=? AND (track_id || '/' || name) IN (SELECT value FROM json_each(?))")
      .bind(id,JSON.stringify(page.results.map(o=>o.track_id+'/'+o.name))).run()
  }
  const result = await db.prepare('DELETE FROM shares WHERE id=? AND NOT EXISTS(SELECT 1 FROM objects WHERE share_id=?)').bind(id,id).run()
  const done = !!result.meta.changes || !page.results.length
  return c.json({deleted:done},done ? 200 : 202)
})
async function usage(c:Ctx) {
  const limits = budgets(c.env)
  const row = await c.env.DB.prepare('SELECT bytes AS storedBytes,COALESCE((SELECT count FROM operations WHERE month=?),0) AS operations FROM storage_usage WHERE id=1')
    .bind(limits.month).first<{storedBytes:number,operations:number}>()
  requireValue(row,503,'configuration_error')
  return {...limits,...row}
}
admin.get('/usage',async c=>c.json(await usage(c)))
admin.get('/shares/:id/events',async c => {
  const id = c.req.param('id')
  const before = integer(Number(c.req.query('before') ?? Number.MAX_SAFE_INTEGER),1,Number.MAX_SAFE_INTEGER)
  const db = c.env.DB
  const [page, totals] = await db.batch<Record<string,number|string|null>>([
    db.prepare(`SELECT id,kind,at,track_id AS trackId,access_method AS accessMethod,login_method AS loginMethod,
      expires_at AS expiresAt,share_expires_at AS shareExpiresAt,
      CASE WHEN ip_expires_at>unixepoch() AND at>unixepoch()-? THEN ip END AS ip,
      country,region,listened_seconds AS listenedSeconds,reason
      FROM events WHERE share_id=? AND id<? ORDER BY id DESC LIMIT 201`)
      .bind(auditIpRetention(c.env)*86400,id,before),
    db.prepare(`SELECT COUNT(*) FILTER(WHERE kind='access') AS accesses,
      COUNT(*) FILTER(WHERE kind='access' AND access_method='link') AS linkAccesses,
      COUNT(*) FILTER(WHERE kind='access' AND access_method='invite_code') AS inviteCodeAccesses,
      COUNT(*) FILTER(WHERE kind='session_opened') AS sessions,
      COUNT(*) FILTER(WHERE kind='session_opened' AND login_method='fixed') AS fixedLogins,
      COUNT(*) FILTER(WHERE kind='session_opened' AND login_method='otp') AS otpLogins,
      COUNT(*) FILTER(WHERE kind='session_opened' AND login_method='google') AS googleLogins,
      COUNT(*) FILTER(WHERE kind='play') AS plays,COUNT(*) FILTER(WHERE kind='replay') AS replays,
      COUNT(*) FILTER(WHERE kind='play_click') AS playClicks,COUNT(*) FILTER(WHERE kind='pause_click') AS pauseClicks,
      COALESCE(SUM(listened_seconds),0) AS listenedSeconds,
      COUNT(*) FILTER(WHERE kind='suspicious_activity') AS suspiciousEvents
      FROM events WHERE share_id=?`).bind(id),
  ])
  const results = page.results.slice(0,200)
  const events = results.map(event=>({...event,at:iso(Number(event.at)),
    expiresAt:event.expiresAt===null ? null : iso(Number(event.expiresAt)),
    shareExpiresAt:event.shareExpiresAt===null ? null : iso(Number(event.shareExpiresAt))}))
  return c.json({events,nextBefore:page.results.length>200 ? results.at(-1)?.id : null,summary:totals.results[0]})
})
admin.delete('/shares/:id/events', async c => {
  const {ids} = await json(c, 4096)
  requireValue(Array.isArray(ids) && ids.length > 0 && ids.length <= 200)
  const events = ids.map(id => integer(id, 1, Number.MAX_SAFE_INTEGER))
  await c.env.DB.prepare('DELETE FROM events WHERE share_id=? AND id IN (SELECT value FROM json_each(?))')
    .bind(c.req.param('id'), JSON.stringify(events)).run()
  return c.json({deleted:true})
})
admin.get('/shares/:id/dev-mail',async c => {
  requireValue(isLocal(c) && c.env.DEV_MAIL==='1',404,'unavailable')
  const mail = await c.env.DB.prepare('SELECT m.code,m.expires FROM dev_mail m JOIN shares s ON s.id=m.share_id WHERE m.share_id=? AND m.expires>? AND s.otp_hash IS NOT NULL')
    .bind(c.req.param('id'),now()).first<{code:string,expires:number}>()
  requireValue(mail,404,'unavailable')
  return c.json({code:mail.code,expiresAt:iso(mail.expires)})
})
admin.post('/maintenance',async c=>{ await cleanup(c.env); return c.json({ok:true}) })
