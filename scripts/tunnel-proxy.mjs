import { createServer, request } from 'node:http'
import { pipeline } from 'node:stream'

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

export function startTunnelProxy(origin, proof, bind) {
  const host = new URL(origin).host
  const proxy = createServer({requestTimeout:60_000}, (incoming, outgoing) => {
    const path = incoming.url || ''
    if (incoming.headers.host !== host || !path.startsWith('/') || path.startsWith('//') ||
        /^\/api\/admin(?:[/?]|$)/i.test(path)) return end(outgoing,404,'not_found')
    if (!['GET','HEAD'].includes(incoming.method) && incoming.headers.origin !== origin) {
      return end(outgoing,403,'origin_rejected')
    }
    const headers = forwardedHeaders(incoming.headers)
    headers.host = host
    headers['x-openwaves-tunnel-proof'] = proof
    const upstream = request({host:'127.0.0.1', port:8787, path, method:incoming.method, headers}, response => {
      outgoing.writeHead(response.statusCode,forwardedHeaders(response.headers))
      pipeline(response,outgoing,()=>{})
    })
    upstream.on('error', () => {
      if (outgoing.headersSent) outgoing.destroy()
      else end(outgoing,502,'origin_unavailable')
    })
    outgoing.on('close', () => {
      if (!outgoing.writableEnded) upstream.destroy()
    })
    pipeline(incoming,upstream,()=>{})
  })
  proxy.listen(8788,bind)
  return proxy
}
