import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { Miniflare, Response } from 'miniflare'
import { readdir, readFile } from 'node:fs/promises'
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { unstable_splitSqlQuery } from 'wrangler'

const origin = 'http://localhost'
const publicOrigin = 'https://play.example.test'
const tunnelProof = randomBytes(32).toString('hex')
const adminSecret = randomBytes(32).toString('hex')
const track = randomUUID()
const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6.0,\nseg00000.ts\n#EXTINF:6.0,\nseg00001.ts\n#EXT-X-ENDLIST\n'
const segment = new Uint8Array([0x47,0,0])
const limits = { STORAGE_LIMIT_BYTES:'1000000', MONTHLY_OPERATION_LIMIT:'10000' }
const googleClient = 'test.apps.googleusercontent.com'
const googleCallback = '/api/rooms/google/callback'
const googleRedirect = origin + googleCallback
const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:2048})
const googleKey = {...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'}
const exchanges = new Map<string,{verifierHash:string,idToken:string}>()
let tokenRequests = 0
const legacyId = randomUUID()
const legacyTrack = randomUUID()
const legacyGrant = randomUUID()
let mf: Miniflare
let tunnel: Miniflare
let db: Awaited<ReturnType<Miniflare['getD1Database']>>
beforeAll(async()=>{
  const compiled = await build({entryPoints:['worker/index.ts'],bundle:true,format:'esm',target:'es2022',write:false})
  const vars = {ADMIN_TOKEN:adminSecret,AUTH_SECRET:randomBytes(32).toString('hex'),DEV_MAIL:'1',...limits,
    GOOGLE_CLIENT_ID:googleClient,GOOGLE_CLIENT_SECRET:'synthetic-test-secret',GOOGLE_REDIRECT_URI:googleRedirect}
  const artifact = {mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm' as const,contents:compiled.outputFiles[0].text}}}
  tunnel = new Miniflare({cf:false,logRequests:false,telemetry:{enabled:false},workers:[{config:{
    name:'openwaves-tunnel-test',compatibilityDate:'2026-11-27',manifest:artifact,
    env:{PUBLIC_ORIGIN:{type:'text',value:publicOrigin},ADMIN_TOKEN:{type:'text',value:adminSecret},
      TUNNEL_PROOF:{type:'text',value:tunnelProof}}
  }}]})
  mf = new Miniflare({cf:false,logRequests:false,telemetry:{enabled:false},workers:[{config:{
    name:'openwaves-test',compatibilityDate:'2026-11-27',
    manifest:artifact,
    env:{DB:{type:'d1',id:'DB'},AUDIO:{type:'r2',name:'test-audio'},
      ...Object.fromEntries(Object.entries(vars).map(([k,value])=>[k,{type:'text',value}]))}
  },dev:{outboundService:{type:'fetcher', async handler(request) {
    if (request.url==='https://www.googleapis.com/oauth2/v3/certs') return Response.json({keys:[googleKey]})
    if (request.url!=='https://oauth2.googleapis.com/token') return new Response(null,{status:404})
    tokenRequests++
    const body = new URLSearchParams(await request.text())
    const exchange = exchanges.get(body.get('code') ?? '')
    if (!exchange || request.method!=='POST' || body.get('grant_type')!=='authorization_code' ||
      body.get('client_id')!==googleClient || body.get('client_secret')!==vars.GOOGLE_CLIENT_SECRET ||
      body.get('redirect_uri')!==googleRedirect ||
      createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')!==exchange.verifierHash) {
      return Response.json({error:'invalid_grant'},{status:400})
    }
    return Response.json({id_token:exchange.idToken,access_token:'discarded'})
  }}}}]})
  db = await mf.getD1Database('DB')
  const migration = (await readFile('migrations/0001_room.sql','utf8')).trim()
  for (const statement of migration.split(/;\s*(?=CREATE (?:TABLE|TRIGGER|INDEX)|INSERT INTO storage_usage VALUES)/)) {
    await db.prepare(statement).run()
  }
  await db.batch([
    db.prepare(`INSERT INTO shares(id,recipient,mode,token_hash,spec_hash,state,created,max_sessions,session_minutes,allow_seek)
      VALUES(?,'Legacy','email','existing-token','existing-spec','active',unixepoch(),1,30,1)`).bind(legacyId),
    db.prepare(`INSERT INTO tracks VALUES(?,?,0,'Legacy track','1','',8,'[]','legacy-watermark',1)`).bind(legacyId,legacyTrack),
    db.prepare(`INSERT INTO objects(share_id,track_id,name,size,digest,ready) VALUES(?,?,'seg00000.ts',13,'digest',1)`).bind(legacyId,legacyTrack),
    db.prepare("INSERT INTO sessions VALUES('existing-session',?,unixepoch()+300)").bind(legacyId),
    db.prepare("INSERT INTO grants(session_hash,share_id,track_id,id,started) VALUES('existing-session',?,?,?,unixepoch())").bind(legacyId,legacyTrack,legacyGrant),
    db.prepare("UPDATE shares SET otp_hash='existing-otp',otp_expires=unixepoch()+300 WHERE id=?").bind(legacyId),
    db.prepare("INSERT INTO dev_mail VALUES(?,'12345678',unixepoch()+300)").bind(legacyId),
  ])
  const upgrades = (await readdir('migrations')).filter(name=>name.endsWith('.sql') && name>'0001_room.sql').sort()
  for (const name of upgrades) {
    const sql = await readFile('migrations/'+name,'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map(statement=>db.prepare(statement)))
  }
})
afterAll(async()=>{ await Promise.all([mf?.dispose(),tunnel?.dispose()]) })
const adminPath = '/api/admin/shares'
function http(path:string,method='GET',payload?:unknown,headers:Record<string,string>={}) {
  const raw = payload instanceof Uint8Array || typeof payload==='string'
  const body = raw ? payload : payload===undefined ? undefined : JSON.stringify(payload)
  return mf.dispatchFetch(origin+path,{method,body,headers:{Origin:origin,'Content-Type':raw?'application/octet-stream':'application/json',...headers}})
}
const admin = (path:string,method='GET',payload?:unknown) => http(path,method,payload,{Authorization:'Bearer '+adminSecret})
async function checked(response:Awaited<ReturnType<typeof http>>,status=200) {
  const text = await response.text()
  expect(response.status,text).toBe(status)
  return JSON.parse(text)
}
function spec(extra:Record<string,unknown>={}) {
  return {id:randomUUID(),token:randomBytes(32).toString('hex'),recipient:'Teste autorizado',mode:'link',
    tracks:[{id:track,title:'Faixa sintética',version:'1',description:'',duration:12,peaks:[0.5,-0.2],watermark:randomBytes(16).toString('hex'),segments:2}],...extra}
}
type Room = ReturnType<typeof spec>
const path = (room:Room) => '/api/rooms/'+room.id
const objectPath = (room:Room,name:string) => adminPath+'/'+room.id+'/tracks/'+track+'/objects/'+name
it('reports only ready objects with the registered digest when resuming a publication', async () => {
  const room = spec()
  await checked(await admin(adminPath,'POST',room),201)
  await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment),201)
  const digest = createHash('sha256').update(segment).digest('hex')
  const inventory = adminPath+'/'+room.id+'/ready'
  const payload = {objects:[
    [track,'seg00000.ts','0'.repeat(64)],
    [track,'seg00001.ts',digest],
    [track,'seg00000.ts',digest],
  ]}
  await checked(await http(inventory,'POST',payload),401)
  expect(await checked(await admin(inventory,'POST',payload))).toEqual({ready:[2]})
  await checked(await admin(adminPath+'/'+room.id,'DELETE'))
})
async function publish(extra:Record<string,unknown>={}) {
  const room = spec(extra)
  const {publicAlias} = await checked(await admin(adminPath,'POST',room),201)
  await checked(await admin(objectPath(room,'index.m3u8'),'PUT',manifest),201)
  await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment),201)
  await checked(await admin(objectPath(room,'seg00001.ts'),'PUT',segment),201)
  await checked(await admin(adminPath+'/'+room.id+'/publish','POST',{}))
  return {...room,publicAlias:publicAlias as string}
}
it('resolves a published invitation code while preserving verification and revocation', async () => {
  const inviteCode = '7MKJ82DFPXGW4NRQ'
  const room = await publish({mode:'email',email:'guest@example.test',inviteCode})
  const resolve = (code:string) => http('/api/rooms/resolve','POST',{code})
  expect(room.publicAlias).toMatch(/^faixa-sintetica-[a-f0-9]{6}$/)
  expect(await checked(await resolve('7mkj-82df-pxgw-4nrq'))).toEqual({id:room.publicAlias})
  const publicPath = '/api/rooms/'+room.publicAlias
  expect((await checked(await http(publicPath+'/inspect','POST',{token:inviteCode}))).mode).toBe('email')
  await checked(await http(publicPath+'/unlock','POST',{token:inviteCode,code:inviteCode}),403)
  await checked(await http(publicPath),401)
  await checked(await admin(adminPath+'/'+room.id+'/revoke','POST',{}))
  expect(await checked(await resolve(inviteCode),404)).toEqual({error:'share_unavailable'})
  await checked(await admin(adminPath+'/'+room.id,'DELETE'))
})
it('adds a code to an existing invite without replacing its link and rejects expired invites', async () => {
  const room = await publish()
  await db.prepare('UPDATE shares SET public_alias=NULL WHERE id=?').bind(room.id).run()
  const inviteCode = '2CGT6MHFVYWK3AQS'
  const register = adminPath+'/'+room.id+'/invite-code'
  const credentials = {token:room.token,inviteCode}
  await checked(await admin(register,'POST',{...credentials,token:'0'.repeat(64)}),409)
  const recovered = await checked(await admin(register,'POST',credentials))
  expect(recovered).toEqual({registered:true,publicAlias:expect.stringMatching(/^faixa-sintetica-[a-f0-9]{6}$/)})
  expect(await checked(await admin(register,'POST',credentials))).toEqual(recovered)
  await checked(await http(path(room)+'/inspect','POST',{token:room.token}))
  expect(await checked(await http('/api/rooms/resolve','POST',{code:inviteCode}))).toEqual({id:recovered.publicAlias})
  await db.prepare('UPDATE shares SET expires=unixepoch()-1 WHERE id=?').bind(room.id).run()
  expect(await checked(await http('/api/rooms/resolve','POST',{code:inviteCode}),404)).toEqual({error:'share_unavailable'})
  await checked(await admin(adminPath+'/'+room.id,'DELETE'))
})
it('serves the same authenticated room under its alias and uses that alias in media URLs', async () => {
  const room = await publish()
  try {
    expect((await checked(await admin(adminPath,'POST',room))).publicAlias).toBe(room.publicAlias)
    const publicRoom = {...room,id:room.publicAlias}
    const cookie = await unlock(publicRoom)
    expect(await checked(await info(publicRoom,cookie))).toEqual(await checked(await info(room,cookie)))
    const {manifest:mediaPath} = await checked(await play(publicRoom,cookie))
    expect(mediaPath).toMatch(new RegExp('^/api/rooms/'+room.publicAlias+'/stream/'))
    expect(await (await http(mediaPath,'GET',undefined,{Cookie:cookie})).text()).toBe(manifest)
  } finally {
    await checked(await admin(adminPath+'/'+room.id,'DELETE'))
  }
})
it('limits repeated code lookups and rejects cross-origin submissions', async () => {
  const resolve = '/api/rooms/resolve'
  const payload = {code:'A'.repeat(16)}
  await checked(await http(resolve,'POST',payload,{Origin:'https://other.example.test'}),403)
  const headers = {'CF-Connecting-IP':'192.0.2.10'}
  for (let i=0; i<30; i++) await checked(await http(resolve,'POST',payload,headers),404)
  await checked(await http(resolve,'POST',payload,headers),429)
})
it('preserva a origem HTTPS do túnel e mantém a API administrativa local', async () => {
  const url = origin+'/api/rooms/'+randomUUID()+'/unhandled'
  const request = (proof?:string) => tunnel.dispatchFetch(url,{
    method:'POST',headers:{Origin:publicOrigin,...(proof ? {'X-OpenWaves-Tunnel-Proof':proof} : {})},
  })
  expect(await checked(await request(tunnelProof),404)).toEqual({error:'not_found'})
  expect((await request()).status).toBe(403)
  expect((await request('0'.repeat(64))).status).toBe(403)
  const response = await tunnel.dispatchFetch('http://play.example.test/api/admin/usage',{
    headers:{Authorization:'Bearer '+adminSecret},
  })
  expect(response.status).toBe(404)
})
const requestSession = (r:Room,code?:string) => http(path(r)+'/unlock','POST',{token:r.token,code})
async function unlock(r:Room,code?:string) {
  const resp = await requestSession(r,code)
  await checked(resp)
  const cookie = resp.headers.get('Set-Cookie')!
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Secure')
  expect(cookie).toContain('SameSite=Strict')
  return cookie.split(';')[0]
}
const play = (r:Room,Cookie:string,body:object={}) => http(path(r)+'/tracks/'+track+'/play','POST',body,{Cookie})
const info = (r:Room,Cookie:string) => http(path(r),'GET',undefined,{Cookie})
it('reports invite access and fixed-code activity without accepting local location headers', async () => {
  const code = '13579246'
  const inviteCode = 'B34JK5MW8S47ACDX'
  const room = await publish({mode:'code',code,inviteCode})
  const eventsPath = adminPath+'/'+room.id+'/events'
  try {
    await checked(await http(eventsPath),401)
    await checked(await http(path(room)+'/inspect','POST',{token:room.token},{
      'CF-Connecting-IP':'192.0.2.123','CF-IPCountry':'BR','X-Forwarded-For':'192.0.2.124',
    }))
    await checked(await http(path(room)+'/inspect','POST',{token:inviteCode}))
    for (let i=0;i<3;i++) await checked(await requestSession(room,'incorrect'),403)
    const response = await http(path(room)+'/unlock','POST',{token:inviteCode,code})
    await checked(response)
    const data = await checked(await admin(eventsPath))
    expect(data.events).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:'access',accessMethod:'link',ip:null,country:null,region:null}),
      expect.objectContaining({kind:'access',accessMethod:'invite_code'}),
      expect.objectContaining({kind:'session_opened',accessMethod:'invite_code',loginMethod:'fixed',expiresAt:expect.any(String)}),
      expect.objectContaining({kind:'suspicious_activity',reason:'repeated_invalid_credentials',loginMethod:'fixed'}),
    ]))
    expect(data.summary).toMatchObject({linkAccesses:1,inviteCodeAccesses:1,sessions:1,fixedLogins:1,suspiciousEvents:1})
    expect(JSON.stringify(data)).not.toContain(inviteCode)
    expect(JSON.stringify(data)).not.toContain(room.token)
    expect(JSON.stringify(data)).not.toContain(code)
  } finally {
    await checked(await admin(adminPath+'/'+room.id,'DELETE'))
  }
})
it('caps reported listening time independently of authoritative play grants', async () => {
  const room = await publish()
  const eventsPath = adminPath+'/'+room.id+'/events'
  try {
    const cookie = await unlock(room)
    const {grantId} = await checked(await play(room,cookie))
    const activityPath = path(room)+'/tracks/'+track+'/activity'
    const activity = (payload:object,Cookie=cookie) => http(activityPath,'POST',{grantId,...payload},
      {Cookie,'X-OpenWaves-Playback-Metrics':'enabled'})
    await checked(await http(activityPath,'POST',{grantId,action:'play_click'},{Cookie:cookie}))
    expect((await checked(await admin(eventsPath))).summary.playClicks).toBe(0)
    await checked(await activity({action:'progress',listenedSeconds:12},''),401)
    await checked(await activity({action:'play_click'}))
    await db.prepare('UPDATE grants SET started=unixepoch()-20 WHERE id=?').bind(grantId).run()
    await checked(await activity({action:'progress',listenedSeconds:30}))
    await checked(await activity({action:'pause_click',listenedSeconds:30}))
    const data = await checked(await admin(eventsPath))
    expect(data.summary).toMatchObject({plays:1,replays:0,playClicks:1,pauseClicks:1,listenedSeconds:12})
    const sample = data.events.find((event:{kind:string})=>event.kind==='listening')
    expect(sample).toMatchObject({listenedSeconds:12,trackId:track})
    await checked(await admin(eventsPath,'DELETE',{ids:[sample.id]}))
    await checked(await activity({action:'progress',listenedSeconds:30}))
    expect((await checked(await admin(eventsPath))).summary.listenedSeconds).toBe(0)
    await checked(await http(path(room)+'/logout','POST',{}, {Cookie:cookie}))
    await checked(await http(path(room)+'/logout','POST',{}, {Cookie:cookie}))
    const {events} = await checked(await admin(eventsPath))
    expect(events.filter((event:{kind:string})=>event.kind==='session_closed'))
      .toEqual([expect.objectContaining({accessMethod:'link',expiresAt:expect.any(String)})])
  } finally {
    await checked(await admin(adminPath+'/'+room.id,'DELETE'))
  }
})
it('hides raw IPs at expiry and removes them during maintenance while keeping coarse location', async () => {
  const room = await publish()
  try {
    const {meta} = await db.prepare(`INSERT INTO events(share_id,kind,at,ip,ip_expires_at,country,region)
      VALUES(?,'access',unixepoch()-30,'192.0.2.123',unixepoch()+60,'BR','SP')`).bind(room.id).run()
    const id = meta.last_row_id
    const eventsPath = adminPath+'/'+room.id+'/events'
    const get = async () => (await checked(await admin(eventsPath))).events[0]
    expect(await get()).toMatchObject({ip:'192.0.2.123',country:'BR',region:'SP'})
    await db.prepare('UPDATE events SET ip_expires_at=unixepoch()-1 WHERE id=?').bind(id).run()
    expect(await get()).toMatchObject({ip:null,country:'BR',region:'SP'})
    await checked(await admin('/api/admin/maintenance','POST',{}))
    expect(await db.prepare('SELECT ip,ip_expires_at,country,region FROM events WHERE id=?').bind(id).first())
      .toEqual({ip:null,ip_expires_at:null,country:'BR',region:'SP'})
  } finally {
    await checked(await admin(adminPath+'/'+room.id,'DELETE'))
  }
})
const googleStart = (r:Room, headers:Record<string,string>={}) => http(path(r)+'/google/start','POST',{token:r.token},headers)
async function startGoogle(r:Room) {
  const response = await googleStart(r)
  const {url} = await checked(response)
  const cookie = response.headers.get('Set-Cookie')!
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Secure')
  expect(cookie).toContain('SameSite=Lax')
  const auth = new URL(url)
  expect(auth.origin+auth.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  expect(auth.searchParams.get('redirect_uri')).toBe(googleRedirect)
  expect(auth.searchParams.get('scope')).toBe('openid email')
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
  expect(auth.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(auth.searchParams.get('state')).toMatch(/^[0-9a-f]{64}$/)
  expect(auth.searchParams.get('nonce')).toMatch(/^[0-9a-f]{64}$/)
  expect(url).not.toContain(r.token)
  return {auth,cookie:cookie.split(';')[0]}
}
type GoogleIntent = Awaited<ReturnType<typeof startGoogle>>
function googleCode(intent:GoogleIntent,claims:Record<string,unknown>={},badSignature=false) {
  const now = Math.floor(Date.now()/1000)
  const payload = {iss:'https://accounts.google.com',aud:googleClient,exp:now+300,iat:now,sub:'synthetic-subject',
    email:'listener@gmail.com',email_verified:true,nonce:intent.auth.searchParams.get('nonce'),...claims}
  const jwt = [{alg:'RS256',kid:googleKey.kid},payload].map(p=>Buffer.from(JSON.stringify(p)).toString('base64url')).join('.')
  const signature = sign('sha256',Buffer.from(jwt),privateKey)
  if (badSignature) signature[0]^=1
  const code = randomUUID()
  exchanges.set(code,{verifierHash:intent.auth.searchParams.get('code_challenge')!,idToken:jwt+'.'+signature.toString('base64url')})
  return code
}
function callback(intent:GoogleIntent,query:Record<string,string>,Cookie=intent.cookie) {
  const params = new URLSearchParams({state:intent.auth.searchParams.get('state')!,...query})
  return mf.dispatchFetch(origin+googleCallback+'?'+params,{headers:{Cookie},redirect:'manual'})
}
describe('migração de convites e login Google em D1 local',()=>{
  it('preserva dados e vínculos do esquema anterior, incluindo inventário, OTP e histórico',async()=>{
    expect(await db.prepare('SELECT mode,plays,otp_hash FROM shares WHERE id=?').bind(legacyId).first()).toEqual({mode:'email',plays:1,otp_hash:'existing-otp'})
    expect(await db.prepare('SELECT watermark FROM tracks WHERE share_id=?').bind(legacyId).first('watermark')).toBe('legacy-watermark')
    expect(await db.prepare('SELECT ready FROM objects WHERE share_id=?').bind(legacyId).first('ready')).toBe(1)
    expect(await db.prepare('SELECT hash FROM sessions WHERE share_id=?').bind(legacyId).first('hash')).toBe('existing-session')
    expect(await db.prepare('SELECT id FROM grants WHERE share_id=?').bind(legacyId).first('id')).toBe(legacyGrant)
    expect((await db.prepare('SELECT kind FROM events WHERE share_id=? ORDER BY id').bind(legacyId).all()).results).toEqual([{kind:'session_opened'},{kind:'play'}])
    expect(await db.prepare('SELECT code FROM dev_mail WHERE share_id=?').bind(legacyId).first('code')).toBe('12345678')
    expect(await db.prepare('SELECT bytes FROM storage_usage').first('bytes')).toBe(13)
    await db.prepare('DELETE FROM shares WHERE id=?').bind(legacyId).run()
    expect(await db.prepare('SELECT id FROM grants WHERE share_id=?').bind(legacyId).first()).toBeNull()
    expect(await db.prepare('SELECT bytes FROM storage_usage').first('bytes')).toBe(0)
  })
  it('só revela contexto com a chave e exige Google somente na modalidade configurada',async()=>{
    const room = await publish({mode:'google',email:'Listener@GMAIL.COM',maxPlays:2,allowSeek:false})
    expect(await checked(await http(path(room)+'/inspect','POST',{token:room.token}))).toEqual({
      mode:'google',recipient:'Teste autorizado',maxPlays:2,remaining:2,allowSeek:false,expiresAt:null,
    })
    expect((await checked(await requestSession(room),403)).error).toBe('google_required')
    expect((await googleStart(room,{Origin:'https://elsewhere.invalid'})).status).toBe(403)
    const otherOrigin = 'https://room.example.invalid'
    const unconfigured = await mf.dispatchFetch(otherOrigin+path(room)+'/google/start',{
      method:'POST',headers:{Origin:otherOrigin,'Content-Type':'application/json'},body:JSON.stringify({token:room.token}),
    })
    expect((await checked(unconfigured,503)).error).toBe('google_unconfigured')
    await expect(db.prepare("INSERT INTO sessions(hash,share_id,expires) VALUES('unauthenticated',?,unixepoch()+300)")
      .bind(room.id).run()).rejects.toThrow('google_session_identity_required')
    const link = await publish()
    expect((await googleStart(link)).status).toBe(400)
    await unlock(link)
    await db.prepare('UPDATE shares SET expires=unixepoch()-1 WHERE id=?').bind(room.id).run()
    expect((await checked(await http(path(room)+'/inspect','POST',{token:room.token}),410)).error).toBe('share_expired')
    await checked(await admin(adminPath+'/'+room.id+'/revoke','POST',{}))
    expect((await checked(await http(path(room)+'/inspect','POST',{token:room.token}),410)).error).toBe('share_revoked')
    expect((await checked(await http(path(room)+'/inspect','POST',{token:randomBytes(32).toString('hex')}),404)).error).toBe('share_unavailable')
  })
  it('retorna à mesma URL pública depois do login Google',async()=>{
    const inviteCode = 'BG3AHEFDMS4PYW6J'
    const room = await publish({mode:'google',email:'listener@gmail.com',inviteCode})
    const publicRoom = {...room,id:room.publicAlias,token:inviteCode}
    const intent = await startGoogle(publicRoom)
    const response = await callback(intent,{code:googleCode(intent)})
    expect(response.headers.get('Location')).toBe('/listen/'+room.publicAlias)
    const cookie = response.headers.getSetCookie().find(header=>header.startsWith('__Host-ow_'+room.id+'='))!
    expect((await checked(await info(publicRoom,cookie.split(';')[0]))).mode).toBe('google')
    const {events} = await checked(await admin(adminPath+'/'+room.id+'/events'))
    expect(events).toEqual([expect.objectContaining({kind:'session_opened',accessMethod:'invite_code',loginMethod:'google'})])
  })
  it('emite uma única sessão vinculada ao navegador, protege o subject e impede retomada por outra conta',async()=>{
    const room = await publish({mode:'google',email:'listener@gmail.com',maxSessions:2})
    const intent = await startGoogle(room)
    const code = googleCode(intent)
    const calls = tokenRequests
    expect((await callback(intent,{code},'')).headers.get('Location')).toBe('/?auth=google_invalid')
    const forgedCookie = intent.cookie.split('=')[0]+'='+randomBytes(32).toString('hex')
    expect((await callback(intent,{code},forgedCookie)).headers.get('Location')).toBe('/?auth=google_invalid')
    expect(tokenRequests).toBe(calls)
    const callbacks = await Promise.all([callback(intent,{code}),callback(intent,{code})])
    expect(callbacks.map(r=>r.headers.get('Location')).sort()).toEqual(['/?auth=google_invalid','/listen/'+room.id])
    expect(tokenRequests-calls).toBe(1)
    const response = callbacks.find(r=>r.headers.get('Location')==='/listen/'+room.id)!
    const cookie = response.headers.getSetCookie().find(header=>header.startsWith('__Host-ow_'+room.id+'='))!
    expect(cookie).toContain('SameSite=Strict')
    expect((await checked(await info(room,cookie.split(';')[0]))).mode).toBe('google')
    expect((await checked(await play(room,cookie.split(';')[0]))).grantId).toBeTruthy()
    expect(await db.prepare('SELECT google_subject_hash FROM shares WHERE id=?').bind(room.id).first('google_subject_hash')).toMatch(/^[0-9a-f]{64}$/)
    const newAccount = await startGoogle(room)
    expect((await callback(newAccount,{code:googleCode(newAccount,{sub:'different-account'})})).headers.get('Location')).toBe('/listen/'+room.id+'?auth=email_unauthorized')
  })
  it('valida assinatura e claims e distingue Gmail/Workspace de endereços externos',async()=>{
    const room = await publish({mode:'google',email:'listener@example.invalid'})
    const cases: Array<[Record<string,unknown>,string,boolean?]> = [
      [{email:'listener@example.invalid'},'email_unauthorized'],
      [{email:'other@example.invalid',hd:'example.invalid'},'email_unauthorized'],
      [{email:'listener@example.invalid',hd:'example.invalid',email_verified:false},'email_unauthorized'],
      [{aud:'other.apps.googleusercontent.com'},'google_invalid'],
      [{iss:'https://elsewhere.invalid'},'google_invalid'],
      [{nonce:'invalid'},'google_invalid'],
      [{exp:1},'google_invalid'],
      [{azp:'other.apps.googleusercontent.com'},'google_invalid'],
      [{},'google_invalid',true],
    ]
    for (const [claims,error,badSignature] of cases) {
      const intent = await startGoogle(room)
      const response = await callback(intent,{code:googleCode(intent,claims,badSignature)})
      expect(response.headers.get('Location')).toBe('/listen/'+room.id+'?auth='+error)
    }
    const workspace = await startGoogle(room)
    const response = await callback(workspace,{code:googleCode(workspace,{email:'listener@example.invalid',hd:'example.invalid'})})
    expect(response.headers.get('Location')).toBe('/listen/'+room.id)
  })
  it('consome state de cancelamento e respeita revogação, expiração e limite durante o retorno',async()=>{
    const room = await publish({mode:'google',email:'listener@gmail.com'})
    const cancelled = await startGoogle(room)
    expect((await callback(cancelled,{error:'access_denied',redirect:'https://elsewhere.invalid'})).headers.get('Location')).toBe('/listen/'+room.id+'?auth=google_cancelled')
    expect((await callback(cancelled,{code:googleCode(cancelled)})).headers.get('Location')).toBe('/?auth=google_invalid')
    const first = await startGoogle(room)
    expect((await callback(first,{code:googleCode(first)})).headers.get('Location')).toBe('/listen/'+room.id)
    const limited = await startGoogle(room)
    expect((await callback(limited,{code:googleCode(limited)})).headers.get('Location')).toBe('/listen/'+room.id+'?auth=session_unavailable')
    const expired = await startGoogle(room)
    await db.prepare('UPDATE google_intents SET expires=unixepoch()-1 WHERE share_id=?').bind(room.id).run()
    expect((await callback(expired,{code:googleCode(expired)})).headers.get('Location')).toBe('/?auth=google_invalid')
    const revoked = await startGoogle(room)
    await checked(await admin(adminPath+'/'+room.id+'/revoke','POST',{}))
    expect((await callback(revoked,{code:googleCode(revoked)})).headers.get('Location')).toBe('/listen/'+room.id+'?auth=share_revoked')
  })
})
describe('publicação e autorizações no D1/R2 local',()=>{
  it('bloqueia novos OTPs ao atingir o orçamento conjunto de e-mail',async()=>{
    const room = await publish({mode:'email',email:'test@example.org'})
    const scope = 'mail-budget:'+new Date().toISOString().slice(0,10)
    await db.prepare('INSERT OR REPLACE INTO rate_windows VALUES(?,80,unixepoch()+3600)').bind(scope).run()
    try {
      expect((await http(path(room)+'/email','POST',{token:room.token})).status).toBe(429)
      expect((await admin(adminPath+'/'+room.id+'/dev-mail')).status).toBe(404)
    } finally {
      await db.prepare('DELETE FROM rate_windows WHERE scope=?').bind(scope).run()
    }
  })
  it('mantém drafts invisíveis, valida o inventário, aceita retries idênticos e reserva bytes uma vez',async()=>{
    const room = spec()
    expect((await http(adminPath,'POST',room)).status).toBe(401)
    await checked(await admin(adminPath,'POST',room),201)
    await checked(await admin(adminPath,'POST',room))
    expect((await admin(adminPath,'POST',{...room,recipient:'Outra pessoa'})).status).toBe(409)
    expect((await requestSession(room)).status).toBe(404)
    expect((await admin(adminPath+'/'+room.id+'/publish','POST',{})).status).toBe(409)
    expect((await admin(objectPath(room,'original.wav'),'PUT',segment)).status).toBe(400)
    expect((await admin(objectPath(room,'seg00002.ts'),'PUT',segment)).status).toBe(400)
    expect((await admin(objectPath(room,'index.m3u8'),'PUT',manifest.replace('seg00000.ts','outside.ts'))).status).toBe(400)
    const before = await checked(await admin('/api/admin/usage'))
    await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment),201)
    await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment))
    expect((await admin(objectPath(room,'seg00000.ts'),'PUT',new Uint8Array([1,2]))).status).toBe(409)
    const after = await checked(await admin('/api/admin/usage'))
    expect(after.storedBytes-before.storedBytes).toBe(segment.byteLength)
    expect(await checked(await admin(adminPath+'/'+room.id,'DELETE'))).toEqual({deleted:true})
    expect((await checked(await admin('/api/admin/usage'))).storedBytes).toBe(before.storedBytes)
  })
  it('preserva uma reprodução única entre abas, refresh e reconexão, incluindo acessos ao HLS',async()=>{
    const room = await publish({maxPlays:1,maxSessions:2})
    const Cookie = await unlock(room)
    const other = await unlock(room)
    expect((await checked(await info(room,Cookie))).playsUsed).toBe(0)
    const results = await Promise.all(Array.from({length:8},()=>play(room,Cookie).then(r=>checked(r))))
    expect(new Set(results.map(r=>r.grantId)).size).toBe(1)
    const current = results[0]
    expect(current.remaining).toBe(0)
    expect((await checked(await info(room,Cookie))).tracks[0].grantId).toBe(current.grantId)
    expect((await checked(await play(room,Cookie))).grantId).toBe(current.grantId)
    expect((await play(room,other)).status).toBe(409)
    expect((await play(room,Cookie,{replayOf:current.grantId})).status).toBe(409)
    const media = current.manifest.replace('index.m3u8','seg00000.ts')
    for (const file of [current.manifest,media,media]) {
      const r = await http(file,'GET',undefined,{Cookie})
      expect(r.status).toBe(200)
      expect(r.headers.get('Cache-Control')).toContain('no-store')
      expect(r.headers.get('Referrer-Policy')).toBe('no-referrer')
      await r.arrayBuffer()
    }
    const events = await checked(await admin(adminPath+'/'+room.id+'/events'))
    expect(events.events.filter((e:{kind:string})=>e.kind==='play')).toHaveLength(1)
  })
  it('limita sessões e reproduções concorrentes, logout libera a vaga e invalida a sessão antiga',async()=>{
    const r = await publish({maxSessions:1})
    const attempts = await Promise.all([requestSession(r),requestSession(r),requestSession(r)])
    expect(attempts.map(x=>x.status).sort()).toEqual([200,409,409])
    const Cookie = attempts.find(x=>x.status===200)!.headers.get('Set-Cookie')!.split(';')[0]
    await checked(await http(path(r)+'/logout','POST',{},{Cookie}))
    expect((await info(r,Cookie)).status).toBe(401)
    await unlock(r)
    const limited = await publish({maxSessions:2,maxPlays:1})
    const cookies = await Promise.all([unlock(limited),unlock(limited)])
    const plays = await Promise.all(cookies.map(x=>play(limited,x)))
    expect(plays.map(x=>x.status).sort()).toEqual([200,409])
  })
  it('cobra o replay explícito uma vez, expira o manifesto anterior e permite uso ilimitado',async()=>{
    for (const maxPlays of [2,null]) {
      const r = await publish({maxPlays})
      const Cookie = await unlock(r)
      const first = await checked(await play(r,Cookie))
      const rest = await Promise.all(Array.from({length:5},()=>play(r,Cookie,{replayOf:first.grantId}).then(r=>checked(r))))
      expect(new Set(rest.map(x=>x.grantId)).size).toBe(1)
      expect(rest[0].grantId).not.toBe(first.grantId)
      expect((await http(first.manifest,'GET',undefined,{Cookie})).status).toBe(403)
      const detail = await checked(await info(r,Cookie))
      expect(detail.playsUsed).toBe(2)
      expect(detail.remaining).toBe(maxPlays===null?null:0)
    }
  })
  it('protege manifestos e segmentos com autorização composta por destinatário, faixa, sessão e grant',async()=>{
    const a = await publish()
    const b = await publish()
    const ca = await unlock(a)
    const cb = await unlock(b)
    const g = await checked(await play(a,ca))
    const media = g.manifest.replace('index.m3u8','seg00001.ts')
    expect((await http(media)).status).toBe(401)
    expect((await http(media,'GET',undefined,{Cookie:cb})).status).toBe(401)
    expect((await http(media.replace(a.id,b.id),'GET',undefined,{Cookie:cb})).status).toBe(403)
    expect((await http(media.replace(track,randomUUID()),'GET',undefined,{Cookie:ca})).status).toBe(403)
    expect((await http(media.replace(g.grantId,randomUUID()),'GET',undefined,{Cookie:ca})).status).toBe(403)
    expect((await http(media.replace('seg00001.ts','original.wav'),'GET',undefined,{Cookie:ca})).status).toBe(404)
    expect((await http(path(a)+'/tracks/'+randomUUID()+'/play','POST',{},{Cookie:ca})).status).toBe(404)
    expect((await http(path(a)+'/logout','POST',{},{Origin:'https://elsewhere.invalid',Cookie:ca})).status).toBe(403)
  })
  it('bloqueia expiração da sessão, revogação e expiração do compartilhamento durante streaming',async()=>{
    for (const action of ['revoke','expire','timeout']) {
      const r = await publish()
      const Cookie = await unlock(r)
      const {manifest} = await checked(await play(r,Cookie))
      if (action==='revoke') await checked(await admin(adminPath+'/'+r.id+'/revoke','POST',{}))
      if (action==='expire') await db.prepare('UPDATE shares SET expires=unixepoch()-1 WHERE id=?').bind(r.id).run()
      if (action==='timeout') await db.prepare('UPDATE sessions SET expires=unixepoch()-1 WHERE share_id=?').bind(r.id).run()
      expect((await http(manifest,'GET',undefined,{Cookie})).status).toBe(403)
      expect((await http(manifest.replace('index.m3u8','seg00001.ts'),'GET',undefined,{Cookie})).status).toBe(403)
      const expected = {revoke:'share_revoked',expire:'share_expired',timeout:'session_expired'}[action]
      expect((await checked(await info(r,Cookie),401)).error).toBe(expected)
      if (action!=='timeout') expect((await requestSession(r)).status).toBe(404)
    }
  })
  it('solicita o código estático em cada sessão nova e limita tentativas por compartilhamento',async()=>{
    const r = await publish({mode:'code',code:'Stage-72819',maxSessions:2})
    expect((await checked(await http(path(r)+'/inspect','POST',{token:r.token}))).mode).toBe('code')
    expect((await requestSession(r)).status).toBe(403)
    const c = await unlock(r,'Stage-72819')
    await checked(await http(path(r)+'/logout','POST',{},{Cookie:c}))
    expect((await requestSession(r)).status).toBe(403)
    await unlock(r,'Stage-72819')
    const res = await Promise.all(Array.from({length:12},()=>requestSession(r,'incorrect')))
    expect(res.some(x=>x.status===429)).toBe(true)
    expect(res.every(x=>x.status===403 || x.status===429)).toBe(true)
  })
  it('entrega OTP só à caixa local administrativa, bloqueia reenvio e consome o código uma única vez',async()=>{
    const r = await publish({mode:'email',email:'listener@example.invalid',maxSessions:3})
    const send = ()=>http(path(r)+'/email','POST',{token:r.token})
    expect(await checked(await send())).toEqual({sent:true})
    expect((await send()).status).toBe(429)
    const mailbox = adminPath+'/'+r.id+'/dev-mail'
    expect((await http(mailbox)).status).toBe(401)
    expect((await mf.dispatchFetch('https://public.example'+mailbox,{headers:{Authorization:'Bearer '+adminSecret}})).status).toBe(404)
    const {code} = await checked(await admin(mailbox))
    expect(code).toMatch(/^\d{8}$/)
    expect((await requestSession(r,'wrong')).status).toBe(403)
    const responses = await Promise.all([requestSession(r,code),requestSession(r,code)])
    expect(responses.filter(x=>x.status===200)).toHaveLength(1)
    expect((await requestSession(r,code)).status).toBe(403)
    expect((await admin(mailbox)).status).toBe(404)
    const {events,summary} = await checked(await admin(adminPath+'/'+r.id+'/events'))
    expect(events).toEqual([expect.objectContaining({kind:'session_opened',accessMethod:'link',loginMethod:'otp'})])
    expect(summary.otpLogins).toBe(1)
  })
  it('não libera saltos adiantados quando a busca está desativada, permite retries sequenciais',async()=>{
    const r = await publish({allowSeek:false})
    const Cookie = await unlock(r)
    const {manifest} = await checked(await play(r,Cookie))
    const get = (name:string)=>http(manifest.replace('index.m3u8',name),'GET',undefined,{Cookie})
    expect((await get('seg00001.ts')).status).toBe(403)
    for (const name of ['seg00000.ts','seg00000.ts','seg00001.ts']) expect((await get(name)).status).toBe(200)
  })
  it('exibe a capa de convite só durante uma sessão autorizada',async()=>{
    const room=spec()
    const cover=Uint8Array.from(Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64'))
    await checked(await admin(adminPath,'POST',room),201)
    try {
      await checked(await admin(objectPath(room,'cover.webp'),'PUT',cover),201)
      expect((await admin(adminPath+'/'+room.id+'/publish','POST',{})).status).toBe(409)
      await checked(await admin(objectPath(room,'index.m3u8'),'PUT',manifest),201)
      await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment),201)
      await checked(await admin(objectPath(room,'seg00001.ts'),'PUT',segment),201)
      await checked(await admin(adminPath+'/'+room.id+'/publish','POST',{}))
      const Cookie=await unlock(room)
      const view=await checked(await info(room,Cookie))
      const artwork=view.tracks[0].cover
      expect((await http(artwork)).status).toBe(401)
      const authorized=await http(artwork,'GET',undefined,{Cookie})
      expect(authorized.headers.get('Content-Type')).toBe('image/webp')
      expect(new Uint8Array(await authorized.arrayBuffer())).toEqual(cover)
      await checked(await admin(adminPath+'/'+room.id+'/revoke','POST',{}))
      expect((await http(artwork,'GET',undefined,{Cookie})).status).toBe(401)
    } finally {
      await checked(await admin(adminPath+'/'+room.id,'DELETE'))
    }
  })
  it('isola a cota de transmissão por convite e preserva a reserva de publicação',async()=>{
    const a = await publish(), b = await publish()
    const cookieA = await unlock(a), cookieB = await unlock(b)
    const {manifest:manifestA} = await checked(await play(a,cookieA))
    const {manifest:manifestB} = await checked(await play(b,cookieB))
    const budget = await checked(await admin('/api/admin/usage'))
    const ceiling = budget.operationLimit-Math.ceil(budget.operationLimit/10)
    await db.prepare('INSERT INTO stream_operations VALUES(?,?,?)')
      .bind(a.id,budget.month,Math.ceil(ceiling/4)-1).run()
    const before = await checked(await admin('/api/admin/usage'))
    const stream = (manifest:string,Cookie:string) => http(manifest,'GET',undefined,{Cookie})
    try {
      expect((await Promise.all([stream(manifestA,cookieA),stream(manifestA,cookieA)]))
        .map(response=>response.status).sort()).toEqual([200,429])
      expect((await stream(manifestB,cookieB)).status).toBe(200)
      expect((await checked(await admin('/api/admin/usage'))).operations).toBe(before.operations+2)
      await db.prepare('UPDATE operations SET count=? WHERE month=?').bind(ceiling,budget.month).run()
      expect(await checked(await stream(manifestB,cookieB),429)).toEqual({error:'stream_budget_reached'})
      const draft = spec()
      await checked(await admin(adminPath,'POST',draft),201)
      await checked(await admin(objectPath(draft,'seg00000.ts'),'PUT',segment),201)
    } finally {
      await db.prepare('UPDATE operations SET count=? WHERE month=?').bind(before.operations+2,budget.month).run()
    }
  })
  it('impede ultrapassar as reservas de bytes e o limite de operações quando há concorrência',async()=>{
    const room = spec()
    await checked(await admin(adminPath,'POST',room),201)
    const usage = await checked(await admin('/api/admin/usage'))
    // Pre-existing reservations simulate near-capacity without large fixtures.
    await db.prepare('UPDATE storage_usage SET bytes=? WHERE id=1').bind(usage.storageLimit-segment.length).run()
    const puts = await Promise.all(['seg00000.ts','seg00001.ts'].map(n=>admin(objectPath(room,n),'PUT',segment)))
    expect(puts.map(r=>r.status).sort()).toEqual([201,503])
    await db.prepare('UPDATE storage_usage SET bytes=(SELECT COALESCE(SUM(size),0) FROM objects) WHERE id=1').run()
    const budget = await checked(await admin('/api/admin/usage'))
    await db.prepare('UPDATE operations SET count=? WHERE month=?').bind(budget.operationLimit-1,budget.month).run()
    const a = spec(), b = spec()
    await checked(await admin(adminPath,'POST',a),201)
    await checked(await admin(adminPath,'POST',b),201)
    const limited = await Promise.all([a,b].map(r=>admin(objectPath(r,'seg00000.ts'),'PUT',segment)))
    expect(limited.map(r=>r.status).sort()).toEqual([201,503])
    expect((await admin(adminPath,'POST',spec())).status).toBe(503)
  })
})
