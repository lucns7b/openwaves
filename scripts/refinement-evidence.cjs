const { chromium } = require('playwright')
const { mkdir, readFile, mkdtemp } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')

const studioURL = process.env.OPENWAVES_STUDIO_URL || 'http://localhost:8765'
const roomURL = process.env.OPENWAVES_TEST_URL || 'http://localhost:8787'
const output = process.env.OPENWAVES_EVIDENCE_DIR || 'docs/refinamento/capturas'
const captureVideo = process.env.OPENWAVES_RECORD_VIDEO === '1'
const roomId = '10000000-0000-4000-8000-000000000001'
const tracks = ['Horizonte de Sal','Luz de Retorno','Depois do Ruído'].map((title,index)=>({
  id: '10000000-0000-4000-8000-00000000000'+(index+2), title,
  version: 'Mix '+(index+1), description: 'Faixa sintética para demonstração.',
  duration: 30, grantId:null,
  peaks: Array.from({length:350},(_,n)=>Math.sin(n*1.54)*(.1+.7*Math.pow(Math.abs(Math.sin(n/31)),.6))),
}))
const state = {
  settings:{brand:'SUNSE7',retention:90}, csrf:'synthetic',
  demos:tracks.map(track=>({id:track.id,title:track.title,archived:0,description:track.description})),
  versions:tracks.map(track=>({...track,id:track.id.replace('1000','2000'),demo_id:track.id,label:track.version,created:'2026-11-30T12:00:00Z',sha256:'0'.repeat(64)})),
  recipients:[{id:'r1',name:'Destinatário de demonstração',email:'test@example.org'}],
  shares:[],shareTracks:[],history:[],playlists:[],playlistItems:[],
}
const audioFixture = silence()

function silence(){
  const size = 8000*2*30
  const buffer = Buffer.alloc(44+size)
  buffer.write('RIFF');buffer.writeUInt32LE(size+36,4);buffer.write('WAVEfmt ',8)
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22)
  buffer.writeUInt32LE(8000,24);buffer.writeUInt32LE(16000,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34)
  buffer.write('data',36);buffer.writeUInt32LE(size,40)
  return buffer
}

async function fixtures(page) {
  await page.route('**/api/**',async route=>{
    const p = new URL(route.request().url()).pathname
    if (p==='/api/state') return route.fulfill({json:state})
    if (p.startsWith('/api/waveform/')) return route.fulfill({json:{duration:30,peaks:tracks[0].peaks}})
    if (p.startsWith('/api/preview/')) {
      const offset=Number(/^bytes=(\d+)-/.exec(route.request().headers().range||'')?.[1])
      if(!Number.isFinite(offset))return route.fulfill({contentType:'audio/wav',body:audioFixture})
      return route.fulfill({status:206,contentType:'audio/wav',headers:{
        'accept-ranges':'bytes','content-range':`bytes ${offset}-${audioFixture.length-1}/${audioFixture.length}`,
      },body:audioFixture.subarray(offset)})
    }
    if (p.endsWith('/inspect')) return route.fulfill({json:{mode:'code',remaining:2,maxPlays:2,expiresAt:null}})
    if (p==='/api/rooms/'+roomId) return route.fulfill({json:{
      recipient:'Destinatário de demonstração',expiresAt:null,sessionExpiresAt:'2030-11-30T23:59:00Z',
      remaining:2,allowSeek:true,tracks,
    }})
    return route.fulfill({json:{}})
  })
}

async function auditA11y(page,label){
  const script = process.env.OPENWAVES_AXE
  if(!script) return
  await page.evaluate(await readFile(script,'utf8'))
  const result = await page.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}}))
  console.log(label, JSON.stringify(result.violations.map(({id,impact,nodes})=>({id,impact,elements:nodes.map(n=>n.target)}))))
}

async function capture(browser,viewport){
  const video = captureVideo && viewport.width===1366
  const context = await browser.newContext({
    viewport,reducedMotion:'reduce',
    ...(video?{recordVideo:{dir:await mkdtemp(path.join(tmpdir(),'openwaves-video-')),size:{width:1024,height:576}}}:{}),
  })
  const page = await context.newPage()
  await fixtures(page)
  const save = async name=>{
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:path.join(output,'depois-'+name+'-'+viewport.width+'.png'),animations:'disabled'})
  }
  const go = async name=>{
    if(viewport.width<=720)await page.getByRole('button',{name:'Menu',exact:true}).click()
    await page.getByRole('navigation',{name:'Painel'}).getByRole('button',{name,exact:true}).click()
    await page.getByRole('heading',{name,exact:true}).waitFor()
  }
  try {
    await page.goto(studioURL)
    await page.getByRole('heading',{name:'Faixas',exact:true}).waitFor()
    await save('biblioteca')
    await auditA11y(page,'estúdio '+viewport.width)
    await page.getByRole('button',{name:'Importar faixa'}).click()
    await save('importacao')
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:tracks[0].title,exact:true}).click()
    const slider = page.getByRole('slider',{name:'Buscar na forma de onda'})
    const box = await slider.boundingBox()
    await page.locator('#studio-wave canvas').first().waitFor()
    await page.waitForFunction(()=>document.querySelector('#listen [data-preview-active]').currentTime>.2)
    if(box){
      await page.mouse.move(box.x+box.width*.25,box.y+box.height*.5)
      await page.mouse.down()
      await page.mouse.move(box.x+box.width*.42,box.y+box.height*.5,{steps:10})
      await page.mouse.up()
      await page.waitForFunction(()=>document.querySelector('#listen [data-preview-active]').currentTime>10)
    }
    await save('player')
    await page.getByRole('button',{name:'Fechar player'}).click()
    await page.locator('.demo-row').first().locator('.row-menu > summary').click()
    await page.locator('.demo-row').first().getByRole('button',{name:'Compartilhar'}).click()
    for(const step of ['recipient','access','review']){
      await page.locator('[data-share-step='+step+']').waitFor()
      await save('convite-'+step)
      if(step!=='review')await page.getByRole('button',{name:'Continuar',exact:true}).click()
    }
    await auditA11y(page,'revisão '+viewport.width)
    await page.keyboard.press('Escape')
    for(const section of ['Compartilhamentos','Destinatários','Histórico','Rastreamento','Configurações']){
      await go(section)
      await save(section.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase())
    }
    await page.goto(roomURL+'/listen/'+roomId)
    await page.getByRole('heading',{name:tracks[0].title}).waitFor()
    await save('sala')
    await auditA11y(page,'sala '+viewport.width)
  } finally {
    const recording = page.video()
    await context.close()
    if(recording){
      await recording.saveAs(path.join(output,'demonstracao-refinamento.webm'))
      await recording.delete()
    }
  }
}

async function run(){
  await mkdir(output,{recursive:true})
  const browser=await chromium.launch({channel:process.env.OPENWAVES_BROWSER_CHANNEL||'msedge'})
  try{
    for(const viewport of [{width:1366,height:768},{width:390,height:844}])await capture(browser,viewport)
  } finally {
    await browser.close()
  }
}

run().catch(error=>{console.error(error);process.exitCode=1})
