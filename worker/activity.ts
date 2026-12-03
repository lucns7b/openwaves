import { auditIpRetention, hasPublicHost, hasTunnelProof, isLocal, mac, now, throttle } from './shared'
import type { Ctx } from './shared'

export type AccessMethod = 'link'|'invite_code'
type LoginMethod = 'fixed'|'otp'|'google'
export type ActivityAction = 'play_click'|'pause_click'|'progress'
type Signal = 'repeated_invalid_credentials'|'session_limit'

function validIp(value:unknown):value is string {
  if (typeof value!=='string' || value.length>45) return false
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split('.').every(part=>String(Number(part))===part && Number(part)<=255)
  }
  if (!value.includes(':') || !/^[0-9a-f:.]+$/i.test(value)) return false
  try { return new URL('https://['+value+']').hostname.length>2 } catch { return false }
}
async function auditNetwork(c:Ctx) {
  const cf = c.req.raw.cf
  let ip:unknown, country:unknown, region:unknown
  if (c.env.TUNNEL_PROOF && hasPublicHost(c) && await hasTunnelProof(c)) {
    ip = c.req.header('X-OpenWaves-Audit-IP')
    country = c.req.header('X-OpenWaves-Audit-Country')
    region = c.req.header('X-OpenWaves-Audit-Region')
  } else if (!c.env.TUNNEL_PROOF && !isLocal(c) && new URL(c.req.url).protocol==='https:' &&
      typeof cf?.colo==='string' && /^[A-Z]{3}$/.test(cf.colo) && !c.req.header('CF-Worker')) {
    ip = c.req.header('CF-Connecting-IP')
    country = cf.country
    region = cf.region
  }
  const coarseCountry = typeof country==='string' && /^[A-Z]{2}$/.test(country) && country!=='XX' ? country : null
  return {
    ip:validIp(ip) && ip!=='2a06:98c0:3600::103' ? ip : null,
    country:coarseCountry,
    region:coarseCountry && typeof region==='string' && /^[\p{L}\p{M}0-9 .’'-]{1,64}$/u.test(region) ? region : null,
  }
}
function ipFields(c:Ctx,ip:string|null) {
  const days = auditIpRetention(c.env)
  return ip && days>0 ? [ip,now()+days*86400] as const : [null,null] as const
}

export async function recordAccess(c:Ctx,id:string,method:AccessMethod,expires:number|null) {
  try {
    await throttle(c.env,'audit-access:'+id+':'+method,24,60)
    const {ip,country,region} = await auditNetwork(c)
    await c.env.DB.prepare(`INSERT INTO events(share_id,kind,at,access_method,expires_at,share_expires_at,ip,ip_expires_at,country,region)
      SELECT id,'access',unixepoch(),?,?,?,?,?,?,? FROM shares WHERE id=?`)
      .bind(method,expires,expires,...ipFields(c,ip),country,region,id).run()
  } catch { /* Analytics does not control room access. */ }
}
export async function recordSessionNetwork(c:Ctx,auditId:string) {
  try {
    const {ip,country,region} = await auditNetwork(c)
    const [rawIp,ipExpiry] = ipFields(c,ip)
    if (rawIp || country) await c.env.DB.prepare(`UPDATE events SET ip=?,ip_expires_at=?,country=?,region=?
      WHERE session_audit_id=? AND kind='session_opened'`).bind(rawIp,ipExpiry,country,region,auditId).run()
  } catch { /* The authenticated session is already open. */ }
}
export async function recordSignal(c:Ctx,id:string,reason:Signal,method:AccessMethod|null,login:LoginMethod|null) {
  try {
    const {ip,country,region} = await auditNetwork(c)
    if (reason==='repeated_invalid_credentials') {
      const source = ip ? await mac(c.env,'audit-network:'+new Date().toISOString().slice(0,10),ip) : 'unknown'
      const scope = 'audit-credentials:'+id+':'+login+':'+source
      const count = await c.env.DB.prepare(`INSERT INTO rate_windows(scope,hits,until) VALUES(?,1,unixepoch()+600)
        ON CONFLICT(scope) DO UPDATE SET hits=CASE WHEN until<=unixepoch() THEN 1 ELSE hits+1 END,
          until=CASE WHEN until<=unixepoch() THEN excluded.until ELSE until END
        WHERE until<=unixepoch() OR hits<3 RETURNING hits`).bind(scope).first<number>('hits')
      if (count!==3) return
    } else {
      await throttle(c.env,'audit-session-limit:'+id,1,600)
    }
    await c.env.DB.prepare(`INSERT INTO events(share_id,kind,at,access_method,login_method,expires_at,reason,ip,ip_expires_at,country,region)
      SELECT id,'suspicious_activity',unixepoch(),?,?,expires,?,?,?,?,? FROM shares WHERE id=?`)
      .bind(method,login,reason,...ipFields(c,ip),country,region,id).run()
  } catch { /* Analytics does not change the authorization result. */ }
}
