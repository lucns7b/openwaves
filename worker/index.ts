import { Hono } from 'hono'
import { admin } from './admin'
import { rooms } from './rooms'
import { brandingKey, cleanup, Fault } from './shared'
import type { App, Bindings } from './shared'

const app = new Hono<App>()
app.use('*',async (c,next)=>{
  await next()
  c.header('Referrer-Policy','no-referrer')
  c.header('X-Robots-Tag','noindex, nofollow, noarchive')
  c.header('X-Content-Type-Options','nosniff')
  c.header('X-Frame-Options','DENY')
  c.header('Permissions-Policy','camera=(), microphone=(), geolocation=()')
  c.header('Cross-Origin-Resource-Policy','same-origin')
  const bundle = /^\/assets\/[^/]+-[\w-]{8,}\.(js|css)$/.exec(c.req.path)
  const type = c.res.headers.get('Content-Type') ?? ''
  const immutable = bundle && c.res.status === 200 &&
    (bundle[1] === 'css' ? type.startsWith('text/css') : /^(application|text)\/javascript\b/.test(type))
  if (bundle && c.res.status === 304) c.res.headers.delete('Cache-Control')
  else c.header('Cache-Control',immutable ? 'public, max-age=31536000, immutable' : 'private, no-store, max-age=0')
  c.header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
})
app.route('/api/admin',admin)
app.route('/api/rooms',rooms)
app.get('/api/branding',async c=>c.json({cover:await c.env.AUDIO.head(brandingKey) ? '/api/branding/cover' : null}))
app.get('/api/branding/cover',async c=>{
  const object = await c.env.AUDIO.get(brandingKey)
  if (!object) return c.notFound()
  return new Response(object.body,{headers:{'Content-Type':'image/webp'}})
})
app.all('/api/*',c=>c.json({error:'not_found'},404))
app.get('/robots.txt',c=>c.text('User-agent: *\nDisallow: /\n'))
app.get('*',c=>c.env.ASSETS.fetch(c.req.raw))
app.onError((err,c)=> err instanceof Fault ? c.json({error:err.reason},err.status) : c.json({error:'internal_error'},500))

export default {
  fetch: app.fetch,
  scheduled(_event:ScheduledController,env:Bindings,ctx:ExecutionContext) { ctx.waitUntil(cleanup(env)) }
}
