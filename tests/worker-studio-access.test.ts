import { randomBytes } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import { once } from 'node:events'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { expect, it, vi } from 'vitest'
import { createStudioAccessProxy } from '../scripts/tunnel-proxy.mjs'

const origin = 'https://studio.example.test'
const issuer = 'https://example.cloudflareaccess.com'
const audience = 'a'.repeat(64)
const allowedEmail = 'studio@example.test'

async function port(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Expected a TCP port')
  return address.port
}

function get(port: number, token?: string) {
  return new Promise<{status: number, body: string}>((resolve, reject) => {
    const headers = {host:new URL(origin).host}
    if (token) Object.assign(headers, {'cf-access-jwt-assertion':token})
    const client = request({host:'127.0.0.1',port,path:'/api/state',headers}, response => {
      response.setEncoding('utf8')
      let body = ''
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({status:response.statusCode ?? 0,body}))
      response.on('error', reject)
    })
    client.on('error', reject)
    client.end()
  })
}

it('forwards only signed Studio Access sessions for configured accounts', async () => {
  const {privateKey,publicKey} = await generateKeyPair('RS256')
  const key = {...await exportJWK(publicKey), kid:'studio-access-test', alg:'RS256'}
  vi.stubGlobal('fetch', async (url: string) => {
    expect(String(url)).toBe(issuer + '/cdn-cgi/access/certs')
    return Response.json({keys:[key]})
  })
  const proof = randomBytes(32).toString('hex')
  const upstream = createServer((req, res) => res.end(JSON.stringify(req.headers)))
  const target = {host:'127.0.0.1', port:await port(upstream)}
  const proxy = createStudioAccessProxy({origin, proof, issuer, audience, allowedEmails:allowedEmail}, target)
  const disabledProxy = createStudioAccessProxy({origin, proof, issuer, audience, allowedEmails:''}, target)
  function signedSession(email: string, aud: string) {
    return new SignJWT({email,type:'app',identity_nonce:'studio-session'})
      .setProtectedHeader({alg:'RS256',kid:key.kid}).setSubject('studio-user')
      .setIssuer(issuer).setAudience(aud).setExpirationTime('5m').sign(privateKey)
  }
  try {
    const gate = await port(proxy)
    const disabledGate = await port(disabledProxy)
    const authorized = await signedSession(allowedEmail, audience)
    expect((await get(disabledGate, authorized)).status).toBe(503)
    expect((await get(gate)).status).toBe(403)
    expect((await get(gate, await signedSession('another@example.test', audience))).status).toBe(403)
    expect((await get(gate, await signedSession(allowedEmail, 'another-app'))).status).toBe(403)
    const response = await get(gate, authorized)
    expect(response.status).toBe(200)
    const headers = JSON.parse(response.body)
    expect(headers['x-openwaves-studio-proof']).toBe(proof)
    expect(headers['x-openwaves-studio-csrf']).toMatch(/^[a-f0-9]{64}$/)
    expect(headers['cf-access-jwt-assertion']).toBeUndefined()
  } finally {
    proxy.close()
    disabledProxy.close()
    upstream.close()
    vi.unstubAllGlobals()
  }
})
