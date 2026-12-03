import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, request } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream'
import { createRemoteJWKSet, jwtVerify } from 'jose'

function end(response, status, error) {
  response.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store'})
  response.end(JSON.stringify({error}))
}

function forwardedHeaders(headers) {
  const result = {...headers}
  for (const name of (headers.connection || '').toLowerCase().split(',')) delete result[name.trim()]
  for (const name of ['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade']) {
    delete result[name]
  }
  return result
}

function forward(incoming, outgoing, target, headers, protectResponse = false) {
  const upstream = request({...target, path:incoming.url, method:incoming.method, headers}, response => {
    const responseHeaders = forwardedHeaders(response.headers)
    if (protectResponse) {
      responseHeaders['cache-control'] = 'private, no-store'
      delete responseHeaders['set-cookie']
    }
    outgoing.writeHead(response.statusCode,responseHeaders)
    pipeline(response,outgoing,()=>{})
  })
  upstream.on('error', () => {
    if (outgoing.headersSent) outgoing.destroy()
    else end(outgoing,502,protectResponse ? 'O estúdio está indisponível no momento.' : 'origin_unavailable')
  })
  outgoing.on('close', () => {
    if (!outgoing.writableEnded) upstream.destroy()
  })
  pipeline(incoming,upstream,()=>{})
}

function auditHeaders(headers, edgeProof) {
  const sentProof = headers['x-openwaves-edge-proof']
  const country = headers['x-openwaves-edge-country']
  const region = headers['x-openwaves-edge-region']
  const ip = headers['cf-connecting-ip']
  for (const name of Object.keys(headers)) {
    if (/^x-openwaves-(edge|audit)-/.test(name)) delete headers[name]
  }
  const validProof = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
  if (!validProof(edgeProof) || !validProof(sentProof) ||
      !timingSafeEqual(Buffer.from(edgeProof),Buffer.from(sentProof))) return
  if (typeof ip === 'string' && isIP(ip)) headers['x-openwaves-audit-ip'] = ip
  if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) {
    headers['x-openwaves-audit-country'] = country
    if (typeof region === 'string' && /^[A-Z0-9-]{1,16}$/.test(region)) headers['x-openwaves-audit-region'] = region
  }
}

export function startTunnelProxy(origin, proof, bind, edgeProof) {
  const host = new URL(origin).host
  const proxy = createServer({requestTimeout:60_000}, (incoming, outgoing) => {
    const path = incoming.url || ''
    if (incoming.headers.host !== host || !path.startsWith('/') || path.startsWith('//') ||
        /^\/api\/admin(?:[/?]|$)/i.test(path)) return end(outgoing,404,'not_found')
    if (!['GET','HEAD'].includes(incoming.method) && incoming.headers.origin !== origin) {
      return end(outgoing,403,'origin_rejected')
    }
    const headers = forwardedHeaders(incoming.headers)
    auditHeaders(headers,edgeProof)
    headers.host = host
    headers['x-openwaves-tunnel-proof'] = proof
    forward(incoming,outgoing,{host:'127.0.0.1',port:8787},headers)
  })
  proxy.listen(8788,bind)
  return proxy
}

export function createStudioAccessProxy({origin, proof, issuer, audience, allowedEmails}, target) {
  const host = new URL(origin).host
  const emails = (allowedEmails || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean)
  const validConfig = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer || '') &&
    /^[a-f0-9]{64}$/.test(audience || '') && emails.length > 0 &&
    emails.every(email => /^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/.test(email))
  const keys = validConfig ? createRemoteJWKSet(new URL('/cdn-cgi/access/certs',issuer)) : null
  const authorizedEmails = new Set(emails)

  return createServer({requestTimeout:60_000}, async (incoming, outgoing) => {
    const path = incoming.url || ''
    if (incoming.headers.host !== host || !/^\/(?![/\\])/.test(path)) {
      return end(outgoing,404,'Página desconhecida.')
    }
    if (!keys) return end(outgoing,503,'O acesso ao estúdio ainda não está configurado.')
    if (!['GET','HEAD'].includes(incoming.method) && incoming.headers.origin !== origin) {
      return end(outgoing,403,'Origem do estúdio inválida.')
    }
    const token = incoming.headers['cf-access-jwt-assertion']
    if (typeof token !== 'string') return end(outgoing,403,'O acesso ao estúdio exige autenticação.')
    let identity
    try {
      const {payload} = await jwtVerify(token,keys,{issuer,audience,algorithms:['RS256'],requiredClaims:['exp']})
      if (payload.type !== 'app' || typeof payload.sub !== 'string' || !payload.sub || typeof payload.identity_nonce !== 'string' ||
          !payload.identity_nonce || typeof payload.email !== 'string' ||
          !authorizedEmails.has(payload.email.toLowerCase())) {
        return end(outgoing,403,'Esta conta não tem acesso ao estúdio.')
      }
      identity = JSON.stringify([payload.sub,payload.identity_nonce])
    } catch {
      return end(outgoing,403,'O acesso ao estúdio exige autenticação.')
    }
    if (outgoing.destroyed) return
    const headers = forwardedHeaders(incoming.headers)
    for (const name of Object.keys(headers)) {
      if (/^(?:cf-|x-openwaves-|x-forwarded-)/.test(name) ||
          ['authorization','cookie','forwarded'].includes(name)) delete headers[name]
    }
    headers.host = host
    headers['x-openwaves-studio-proof'] = proof
    headers['x-openwaves-studio-csrf'] = createHmac('sha256',proof).update(identity).digest('hex')
    forward(incoming,outgoing,target,headers,true)
  })
}
