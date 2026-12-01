import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const base=process.env.LOCALAPPDATA || path.join(homedir(),'.local','share')
const state=path.resolve(process.env.OPENWAVES_WORKER_HOME || path.join(base,'OpenWavesWorker'))
if (/[/\\]OneDrive(?:\s*-\s*[^/\\]+)?(?:[/\\]|$)/i.test(state) || state.startsWith(root)) throw Error('Use um diretório privado fora do projeto e do OneDrive.')
await mkdir(state,{mode:0o700,recursive:true})
async function localSecret(file) {
  await mkdir(path.dirname(file),{mode:0o700,recursive:true})
  try {await writeFile(file,randomBytes(32).toString('hex')+'\n',{mode:0o600,flag:'wx'})}
  catch(e){if(e.code!=='EEXIST')throw e}
  const value=(await readFile(file,'utf8')).trim()
  if (!/^[a-f\d]{64}$/.test(value)) throw Error('Credencial de desenvolvimento inválida.')
  return value
}
const admin=await localSecret(process.env.OPENWAVES_ADMIN_TOKEN_FILE || path.join(state,'admin-token'))
const auth=await localSecret(path.join(state,'auth-secret'))
const googleVars=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI']
  .filter(key=>process.env[key])
  .map(key=>`${key}=${JSON.stringify(process.env[key])}\n`).join('')
await writeFile(path.join(state,'.dev.vars'),`ADMIN_TOKEN=${admin}\nAUTH_SECRET=${auth}\nDEV_MAIL=1\n${googleVars}`,{mode:0o600})
const config=JSON.parse(await readFile(path.join(root,'wrangler.jsonc'),'utf8'))
config.main=path.join(root,config.main)
config.assets.directory=path.join(root,config.assets.directory)
config.d1_databases[0].migrations_dir=path.join(root,'migrations')
delete config.$schema
const cfg=path.join(state,'wrangler.json')
await writeFile(cfg,JSON.stringify(config),{mode:0o600})
const env={...process.env,WRANGLER_SEND_METRICS:'false',CI:'1',WRANGLER_LOG_PATH:path.join(state,'logs')}
const wrangler=path.join(root,'node_modules','wrangler','bin','wrangler.js')
let child
function run(args){
  child=spawn(process.execPath,args,{stdio:'inherit',env,cwd:root})
  return new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Comando local terminou com código '+code)))})
}
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child?.kill(signal))
if(!process.env.OPENWAVES_PREBUILT)await run([path.join(root,'node_modules','vite','bin','vite.js'),'build'])
const dbDir=path.join(state,'emulator')
await run([wrangler,'d1','migrations','apply','DB','--local','--config',cfg,'--persist-to',dbDir])
const bind=process.env.OPENWAVES_CONTAINER==='1'?'0.0.0.0':'127.0.0.1'
console.log('OpenWaves · http://localhost:8787')
await run([wrangler,'dev','--local','--config',cfg,'--persist-to',dbDir,'--ip',bind,'--port','8787','--log-level','error','--infer-origin-from-routes=false','--no-show-interactive-dev-session'])
