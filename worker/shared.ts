import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

export interface Bindings {
  DB: D1Database
  AUDIO: R2Bucket
  ASSETS: Fetcher
  ADMIN_TOKEN: string
  AUTH_SECRET: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GOOGLE_REDIRECT_URI?: string
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  DAILY_EMAIL_LIMIT?: string
  DEV_MAIL?: string
  PUBLIC_ORIGIN?: string
  TUNNEL_PROOF?: string
  STORAGE_LIMIT_BYTES?: string
  MONTHLY_OPERATION_LIMIT?: string
  RETENTION_DAYS?: string
  AUDIT_IP_RETENTION_DAYS?: string
}
export type App = { Bindings: Bindings, Variables: { roomId: string } }
export type Ctx = Context<App>
export type Data = Record<string, unknown>
export const now = () => Math.floor(Date.now() / 1000)
export const iso = (seconds: number) => new Date(seconds * 1000).toISOString()
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const publicAliasPattern = /^(?=[a-z0-9-]{8,71}$)[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{6}$/
export const secretPattern = /^[0-9a-f]{64}$/
export const inviteCodePattern = /^[2-9A-HJ-NP-Z]{16}$/
export const active = "s.state='active' AND (s.expires IS NULL OR s.expires>unixepoch())"
export const artworkNames = new Set(['cover.webp','playlist.webp'])
export const brandingKey = 'branding/cover.webp'
export const maxArtwork = 384 * 1024
export function isWebp(bytes: Uint8Array) {
  const header = new TextDecoder().decode(bytes.subarray(0,12))
  return header.startsWith('RIFF') && header.endsWith('WEBP')
}
const encoder = new TextEncoder()
export class Fault extends Error {
  constructor(readonly status: ContentfulStatusCode, readonly reason: string) { super(reason) }
}
export function requireValue(condition: unknown, status: ContentfulStatusCode = 400, reason = 'invalid_input'): asserts condition {
  if (!condition) throw new Fault(status, reason)
}
export function plain(value: unknown): Data {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value))
  return value as Data
}
export function str(value: unknown, max: number, min = 1): string {
  requireValue(typeof value === 'string' && value.length >= min && value.length <= max)
  return value
}
export function integer(value: unknown, low: number, high: number): number {
  requireValue(typeof value === 'number' && Number.isSafeInteger(value) && value >= low && value <= high)
  return value
}
export function config(value: string | undefined, fallback: number, low = 1): number {
  const result = value === undefined ? fallback : Number(value)
  requireValue(Number.isSafeInteger(result) && result >= low, 503, 'configuration_error')
  return result
}
export async function bounded(c: Ctx, max: number): Promise<Uint8Array<ArrayBuffer>> {
  requireValue(Number(c.req.header('Content-Length') || 0) <= max, 413, 'body_too_large')
  const reader = c.req.raw.body?.getReader()
  requireValue(reader)
  const chunks: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > max) { await reader.cancel(); throw new Fault(413, 'body_too_large') }
    chunks.push(value)
  }
  const result = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}
export async function json(c: Ctx, max = 2048): Promise<Data> {
  requireValue(c.req.header('Content-Type')?.split(';')[0].trim() === 'application/json', 415, 'json_required')
  const bytes = await bounded(c, max)
  try { return plain(JSON.parse(new TextDecoder().decode(bytes))) }
  catch { throw new Fault(400, 'invalid_json') }
}
export function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes instanceof Uint8Array ? bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) : bytes), n => n.toString(16).padStart(2,'0')).join('')
}
export function token(): string { return hex(crypto.getRandomValues(new Uint8Array(32))) }
export async function digest(bytes: Uint8Array<ArrayBuffer>) { return hex(await crypto.subtle.digest('SHA-256', bytes)) }
export async function mac(env: Bindings, purpose: string, value: string) {
  requireValue(env.AUTH_SECRET?.length >= 32, 503, 'configuration_error')
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.AUTH_SECRET), {name:'HMAC',hash:'SHA-256'}, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC',key,encoder.encode(purpose+'\x00'+value)))
}
export async function equalSecrets(a: string, b: string) {
  const [left,right] = await Promise.all([a,b].map(s => crypto.subtle.digest('SHA-256',encoder.encode(s))))
  return crypto.subtle.timingSafeEqual(left,right)
}
export function isLocal(c: Ctx) { return ['localhost','127.0.0.1','[::1]'].includes(new URL(c.req.url).hostname) }
export function requestOrigin(c: Ctx) {
  return c.env.PUBLIC_ORIGIN || new URL(c.req.url).origin
}
export function hasPublicHost(c: Ctx) {
  const origin = c.env.PUBLIC_ORIGIN
  if (!origin) return false
  const host = new URL(origin).host
  return new URL(c.req.url).host===host || c.req.header('Host')?.toLowerCase()===host
}
export async function hasTunnelProof(c: Ctx) {
  const proof = c.env.TUNNEL_PROOF
  const supplied = c.req.header('X-OpenWaves-Tunnel-Proof') || ''
  return !!proof && secretPattern.test(supplied) && await equalSecrets(supplied,proof)
}
export async function matchesRequestOrigin(c: Ctx) {
  return c.env.TUNNEL_PROOF ? hasTunnelProof(c) : c.req.header('Origin')===requestOrigin(c)
}
export function auditIpRetention(env:Bindings) {
  const raw = env.AUDIT_IP_RETENTION_DAYS
  return raw===undefined ? 7 : /^(?:[0-9]|[12][0-9]|30)$/.test(raw) ? Number(raw) : 0
}
export function budgets(env: Bindings) {
  return { storageLimit: config(env.STORAGE_LIMIT_BYTES, 1024**3,0), operationLimit: config(env.MONTHLY_OPERATION_LIMIT, 100000,0), month:new Date().toISOString().slice(0,7) }
}
export async function operation(env: Bindings) {
  const {month,operationLimit} = budgets(env)
  const {meta} = await env.DB.prepare(`INSERT INTO operations(month,count) SELECT ?,1 WHERE ?>0
    ON CONFLICT(month) DO UPDATE SET count=count+1 WHERE count<?`).bind(month,operationLimit,operationLimit).run()
  requireValue(meta.changes, 503, 'operation_budget_reached')
}
export async function streamOperation(env: Bindings, shareId: string) {
  const {month,operationLimit} = budgets(env)
  const streamLimit = operationLimit - Math.ceil(operationLimit/10)
  const inviteLimit = Math.ceil(streamLimit/4)
  // The D1 triggers charge the global budget only when the per-invite write succeeds.
  const {meta} = await env.DB.prepare(`INSERT INTO stream_operations(share_id,month,count)
    SELECT ?,?,1 WHERE ?>0 AND COALESCE((SELECT count FROM operations WHERE month=?),0)<?
    ON CONFLICT(share_id,month) DO UPDATE SET count=count+1 WHERE stream_operations.count<?`)
    .bind(shareId,month,inviteLimit,month,streamLimit,inviteLimit).run()
  requireValue(meta.changes,429,'stream_budget_reached')
}
export async function throttle(env: Bindings, scope: string, limit: number, duration: number) {
  const {meta} = await env.DB.prepare(`INSERT INTO rate_windows(scope,hits,until) VALUES(?,1,unixepoch()+?)
    ON CONFLICT(scope) DO UPDATE SET hits=CASE WHEN until<=unixepoch() THEN 1 ELSE hits+1 END,
    until=CASE WHEN until<=unixepoch() THEN excluded.until ELSE until END
    WHERE until<=unixepoch() OR hits<?`).bind(scope,duration,limit).run()
  requireValue(meta.changes,429,'rate_limited')
}
export async function cleanup(env: Bindings) {
  const ttl = config(env.RETENTION_DAYS,90)
  const {month} = budgets(env)
  for (const [table, condition] of [
    ['events','at < unixepoch()-?'], ['rate_windows','until <= unixepoch()'], ['sessions','expires <= unixepoch()'],
    ['dev_mail','expires <= unixepoch()'],
    ['google_intents','expires <= unixepoch()'],
  ]) {
    const q = env.DB.prepare('DELETE FROM '+table+' WHERE rowid IN (SELECT rowid FROM '+table+' WHERE '+condition+' LIMIT 2000)')
    await (table === 'events' ? q.bind(ttl*86400) : q).run()
  }
  await env.DB.prepare(`UPDATE events SET ip=NULL,ip_expires_at=NULL WHERE id IN
    (SELECT id FROM events WHERE ip IS NOT NULL AND (ip_expires_at<=unixepoch() OR at<=unixepoch()-?) LIMIT 2000)`)
    .bind(auditIpRetention(env)*86400).run()
  await env.DB.prepare('UPDATE shares SET otp_hash=NULL,otp_expires=NULL WHERE otp_expires<=unixepoch()').run()
  await env.DB.prepare('DELETE FROM stream_operations WHERE rowid IN (SELECT rowid FROM stream_operations WHERE month<? LIMIT 2000)')
    .bind(month).run()
}
