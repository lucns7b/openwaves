import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import { Fault, isLocal, requestOrigin, requireValue } from './shared'
import type { Ctx } from './shared'

export const googleCallbackPath = '/google/callback'
const authorizationEndpoint = 'https://accounts.google.com/o/oauth2/v2/auth'
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

export function googleConfig(c:Ctx) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REDIRECT_URI: redirectUri } = c.env
  const origin = requestOrigin(c)
  requireValue(clientId && clientSecret && redirectUri === origin+'/api/rooms'+googleCallbackPath &&
    (origin.startsWith('https://') || isLocal(c)),503,'google_unconfigured')
  return {clientId,clientSecret,redirectUri}
}
type GoogleConfig = ReturnType<typeof googleConfig>

export async function googleAuthorization(config:GoogleConfig,state:string,nonce:string,verifier:string) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
  const url = new URL(authorizationEndpoint)
  url.search = new URLSearchParams({ client_id:config.clientId,redirect_uri:config.redirectUri,scope:'openid email',
    response_type:'code',prompt:'select_account',state,nonce,code_challenge:challenge,code_challenge_method:'S256' }).toString()
  return url.href
}

async function exchangeIdToken(config:GoogleConfig,code:string,verifier:string) {
  let response:Response
  try {
    response = await fetch(tokenEndpoint,{ method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      body:new URLSearchParams({code,code_verifier:verifier,grant_type:'authorization_code',client_id:config.clientId,
        client_secret:config.clientSecret,redirect_uri:config.redirectUri}) })
  } catch { throw new Fault(503,'google_unavailable') }
  if (response.status >= 500 || response.status === 429) throw new Fault(503,'google_unavailable')
  requireValue(response.ok,403,'google_invalid')
  const body = await response.json<{id_token?:unknown}>().catch(()=>null)
  requireValue(typeof body?.id_token==='string' && body.id_token.length<=16384,403,'google_invalid')
  return body.id_token
}

export async function googleIdentity(config:GoogleConfig,code:string,verifier:string) {
  const idToken = await exchangeIdToken(config,code,verifier)
  try {
    const {payload} = await jwtVerify(idToken,googleKeys,{
      algorithms:['RS256'],issuer:['https://accounts.google.com','accounts.google.com'],audience:config.clientId,
      requiredClaims:['iat','exp','sub','nonce','email','email_verified'],maxTokenAge:600,
    })
    requireValue(payload.aud===config.clientId && (payload.azp===undefined || payload.azp===config.clientId) &&
      typeof payload.sub==='string' && /^[\x21-\x7e]{1,255}$/.test(payload.sub) && typeof payload.nonce==='string',403,'google_invalid')
    return {subject:payload.sub,nonce:payload.nonce,email:payload.email,verified:payload.email_verified,hostedDomain:payload.hd}
  } catch (error) {
    if (error instanceof Fault) throw error
    if (error instanceof errors.JWKSTimeout || !(error instanceof errors.JOSEError)) throw new Fault(503,'google_unavailable')
    throw new Fault(403,'google_invalid')
  }
}
