import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { readFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'

const origin = 'http://localhost'
const adminSecret = randomBytes(32).toString('hex')
const track = randomUUID()
const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6.0,\nseg00000.ts\n#EXTINF:6.0,\nseg00001.ts\n#EXT-X-ENDLIST\n'
const segment = new Uint8Array([0x47,0,0])
const limits = { STORAGE_LIMIT_BYTES:'1000000', MONTHLY_OPERATION_LIMIT:'10000' }
let mf: Miniflare
let db: Awaited<ReturnType<Miniflare['getD1Database']>>
beforeAll(async()=>{
  const compiled = await build({entryPoints:['worker/index.ts'],bundle:true,format:'esm',target:'es2022',write:false})
  const vars = {ADMIN_TOKEN:adminSecret,AUTH_SECRET:randomBytes(32).toString('hex'),DEV_MAIL:'1',...limits}
  mf = new Miniflare({cf:false,logRequests:false,telemetry:{enabled:false},workers:[{config:{
    name:'openwaves-test',compatibilityDate:'2026-11-27',
    manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:compiled.outputFiles[0].text}}},
    env:{DB:{type:'d1',id:'DB'},AUDIO:{type:'r2',name:'test-audio'},
      ...Object.fromEntries(Object.entries(vars).map(([k,value])=>[k,{type:'text',value}]))}
  }}]})
  db = await mf.getD1Database('DB')
  const migration = (await readFile('migrations/0001_room.sql','utf8')).trim()
  for (const statement of migration.split(/;\s*(?=CREATE (?:TABLE|TRIGGER|INDEX)|INSERT INTO storage_usage VALUES)/)) {
    await db.prepare(statement).run()
  }
})
afterAll(async()=>{ await mf?.dispose() })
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
async function publish(extra:Record<string,unknown>={}) {
  const room = spec(extra)
  await checked(await admin(adminPath,'POST',room),201)
  await checked(await admin(objectPath(room,'index.m3u8'),'PUT',manifest),201)
  await checked(await admin(objectPath(room,'seg00000.ts'),'PUT',segment),201)
  await checked(await admin(objectPath(room,'seg00001.ts'),'PUT',segment),201)
  await checked(await admin(adminPath+'/'+room.id+'/publish','POST',{}))
  return room
}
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
      expect((await info(r,Cookie)).status).toBe(401)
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
  })
  it('não libera saltos adiantados quando a busca está desativada, permite retries sequenciais',async()=>{
    const r = await publish({allowSeek:false})
    const Cookie = await unlock(r)
    const {manifest} = await checked(await play(r,Cookie))
    const get = (name:string)=>http(manifest.replace('index.m3u8',name),'GET',undefined,{Cookie})
    expect((await get('seg00001.ts')).status).toBe(403)
    for (const name of ['seg00000.ts','seg00000.ts','seg00001.ts']) expect((await get(name)).status).toBe(200)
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
