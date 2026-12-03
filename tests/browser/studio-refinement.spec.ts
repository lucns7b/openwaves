import { expect, test } from '@playwright/test'

const studioURL = process.env.OPENWAVES_STUDIO_URL || 'http://localhost:8765'
const version = '4b700000-0000-4000-8000-000000000001'
const second = '4b700000-0000-4000-8000-000000000002'
const roomId = '4b700000-0000-4000-8000-000000000003'
const peaks = Array.from({length:180}, (_, i)=>Math.abs(Math.sin(i/11)*Math.cos(i/4)))
const lengths = [[360,800],[390,844],[768,1024],[1280,720],[1366,768],[1920,1080]] as const
const track = {id:version,title:'Horizonte de Sal',version:'Mix 1',description:'Faixa de demonstração',duration:12,peaks,grantId:null}
const studio = {
  settings:{brand:'SUNSE7',retention:'90'},csrf:'fixture',
  demos:[{id:'demo',title:track.title,description:track.description,archived:0}],
  versions:[{id:version,demo_id:'demo',label:'Mix 1',duration:12},{id:second,demo_id:'demo',label:'Mix 2',duration:12}],
  recipients:[],shares:[],shareTracks:[],history:[],playlists:[],playlistItems:[],
}

function silentWav(seconds:number) {
  const sampleRate=8000
  const length=sampleRate*seconds*2
  const wav=Buffer.alloc(44+length)
  wav.write('RIFF',0);wav.writeUInt32LE(length+36,4);wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(sampleRate,24);wav.writeUInt32LE(sampleRate*2,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(length,40)
  return wav
}

async function comparisonFixture(page: import('@playwright/test').Page){
  await page.route('**/api/state',route=>route.fulfill({json:{
    ...studio,versions:[{...studio.versions[0],duration:16},{...studio.versions[1],duration:8}],
  }}))
  await page.route('**/api/waveform/*',route=>route.fulfill({json:{duration:8,peaks}}))
  await page.route('**/api/preview/*',route=>{
    const wav=silentWav(route.request().url().endsWith(second)?8:16)
    const start=Number(/^bytes=(\d+)-/.exec(route.request().headers().range||'')?.[1])
    if(!Number.isFinite(start))return route.fulfill({contentType:'audio/wav',body:wav})
    return route.fulfill({status:206,contentType:'audio/wav',headers:{
      'accept-ranges':'bytes','content-range':`bytes ${start}-${wav.length-1}/${wav.length}`,
    },body:wav.subarray(start)})
  })
  await page.goto(studioURL)
  await page.getByRole('button',{name:track.title,exact:true}).click()
  await expect(page.getByRole('button',{name:'Pausar',exact:true})).toBeVisible()
  return page.locator('#listen [data-preview-active]')
}

test('troca A/B em reprodução usa a alternativa preparada no mesmo ponto', async({page})=>{
  const media=await comparisonFixture(page)
  await expect.poll(()=>page.locator('#listen audio[aria-hidden]').evaluate(a=>!(a as HTMLAudioElement).paused)).toBe(true)
  await media.evaluate(async a=>{
    const audio=a as HTMLAudioElement
    const ready=new Promise<void>(resolve=>audio.addEventListener('seeked',()=>resolve(),{once:true}))
    audio.currentTime=4
    await ready
  })
  const before=await media.evaluate(a=>(a as HTMLAudioElement).currentTime)
  await page.getByRole('button',{name:'Alternar para Mix 2'}).click()
  await expect(media).toHaveAttribute('src','/api/preview/'+second)
  const playback=await media.evaluate(a=>({time:(a as HTMLAudioElement).currentTime,paused:(a as HTMLAudioElement).paused,muted:(a as HTMLAudioElement).muted}))
  expect(playback.time).toBeGreaterThanOrEqual(before-.08)
  expect(playback.time).toBeLessThan(before+.7)
  expect(playback.paused).toBe(false)
  expect(playback.muted).toBe(false)
  expect(await page.locator('#listen audio[aria-hidden]').evaluate(a=>(a as HTMLAudioElement).muted)).toBe(true)
})

test('troca pausada mantém o tempo e ignora uma versão que já terminou', async({page})=>{
  const media=await comparisonFixture(page)
  await page.getByRole('button',{name:'Pausar',exact:true}).click()
  async function seek(position:number){
    await media.evaluate(async (a,time)=>{
      const audio=a as HTMLAudioElement
      const ready=new Promise<void>(resolve=>audio.addEventListener('seeked',()=>resolve(),{once:true}))
      audio.currentTime=time
      await ready
    },position)
  }
  await seek(10)
  await page.getByRole('button',{name:'Alternar para Mix 2'}).click()
  await expect(page.getByRole('status').filter({hasText:'Esta versão termina em 0:08'})).toBeVisible()
  await expect(media).toHaveAttribute('src','/api/preview/'+version)
  await seek(4)
  await page.getByRole('button',{name:'Alternar para Mix 2'}).click()
  await expect(media).toHaveAttribute('src','/api/preview/'+second)
  expect(await media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeCloseTo(4,2)
  expect(await media.evaluate(a=>(a as HTMLAudioElement).paused)).toBe(true)
  await seek(8)
  await page.getByRole('button',{name:'Alternar para Mix 1'}).click()
  await expect(media).toHaveAttribute('src','/api/preview/'+version)
  expect(await media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeCloseTo(8,2)
  expect(await media.evaluate(a=>(a as HTMLAudioElement).paused)).toBe(true)
})

test('ouvir segue durante uma troca lenta e a última escolha prevalece', async({page})=>{
  const third='4b700000-0000-4000-8000-000000000004'
  let releaseSlow!:()=>void
  const gate=new Promise<void>(resolve=>{releaseSlow=resolve})
  await page.route('**/api/state',route=>route.fulfill({json:{...studio,versions:[
    ...studio.versions,{...studio.versions[0],id:third,label:'Mix 3'},
  ]}}))
  await page.route('**/api/waveform/*',route=>route.fulfill({json:{duration:12,peaks}}))
  await page.route('**/api/preview/*',async route=>{
    if(route.request().url().endsWith(third))await gate
    await route.fulfill({contentType:'audio/wav',body:silentWav(12)}).catch(()=>{})
  })
  await page.goto(studioURL)
  await page.getByRole('button',{name:track.title,exact:true}).click()
  const audio=page.locator('#listen [data-preview-active]')
  await expect.poll(()=>audio.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
  const picker=page.getByRole('button',{name:'Versão para ouvir'})
  try{
    await picker.click()
    await page.getByRole('option',{name:'Mix 3',exact:true}).click()
    await expect(page.locator('#listen')).toHaveAttribute('aria-busy','true')
    const oldTime=await audio.evaluate(a=>(a as HTMLAudioElement).currentTime)
    await expect.poll(()=>audio.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(oldTime+.1)
    await picker.click()
    await page.getByRole('option',{name:'Mix 2',exact:true}).click()
    await expect(audio).toHaveAttribute('src','/api/preview/'+second)
  }finally{releaseSlow()}
  await expect(audio).toHaveAttribute('src','/api/preview/'+second)
  await expect(page.locator('#listen')).not.toHaveAttribute('aria-busy','true')
})

test('player fixo busca na waveform, troca de versão e mantém a reprodução ao navegar', async({page})=>{
  await page.route('**/api/state',route=>route.fulfill({json:studio}))
  await page.route('**/api/waveform/*',route=>route.fulfill({json:{duration:12,peaks}}))
  const wav = silentWav(12)
  await page.route('**/api/preview/*',route=>{
    const start = Number(/^bytes=(\d+)-/.exec(route.request().headers().range || '')?.[1])
    if(!Number.isFinite(start))return route.fulfill({contentType:'audio/wav',body:wav})
    return route.fulfill({status:206,contentType:'audio/wav',headers:{
      'accept-ranges':'bytes','content-range':`bytes ${start}-${wav.length-1}/${wav.length}`,
    },body:wav.subarray(start)})
  })
  await page.goto(studioURL)
  await page.getByRole('button',{name:track.title,exact:true}).click()
  const media=page.locator('#listen [data-preview-active]')
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
  const seek=page.getByRole('slider',{name:'Buscar na forma de onda'})
  await expect(seek).toBeEnabled()
  await expect(page.locator('#studio-wave').locator('canvas').first()).toBeVisible()
  const box=await seek.boundingBox()
  expect(box).toBeTruthy()
  await media.evaluate(audio => audio.addEventListener('seeking', () => {
    audio.dataset.seekCount = String(Number(audio.dataset.seekCount || 0) + 1)
  }))
  await page.mouse.move(box!.x+box!.width*.3,box!.y+box!.height/2)
  await page.mouse.down()
  await page.mouse.move(box!.x+box!.width*.65,box!.y+box!.height/2,{steps:5})
  await expect(media).not.toHaveAttribute('data-seek-count', /.+/, { timeout: 500 })
  await page.mouse.up()
  await expect(media).toHaveAttribute('data-seek-count', '1')
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(6)
  await page.getByRole('button',{name:'Histórico',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Histórico',exact:true})).toBeVisible()
  expect(await page.locator('.page').evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).paused)).toBe(false)
  await page.goBack()
  await expect(page.getByRole('heading',{name:'Faixas',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Versão para ouvir'}).click()
  await page.getByRole('option',{name:'Mix 2',exact:true}).click()
  await expect(media).toHaveAttribute('src','/api/preview/'+second)
  await expect(page.locator('audio[data-preview-active]')).toHaveCount(1)
})

test('estúdio e sala preservam a largura nas seis resoluções do briefing', async({page})=>{
  await page.route('**/api/state',route=>route.fulfill({json:studio}))
  await page.route('**/api/rooms/'+roomId,route=>route.fulfill({json:{
    recipient:'Convidado sintético',remaining:2,allowSeek:true,expiresAt:null,tracks:[track],
  }}))
  for(const [width,height] of lengths){
    await page.setViewportSize({width,height})
    await page.goto(studioURL)
    await expect(page.getByRole('heading',{name:'Faixas',exact:true})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),`estúdio ${width}`).toBeLessThanOrEqual(width)
    await page.goto('/listen/'+roomId)
    await expect(page.getByRole('heading',{name:track.title,exact:true})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),`sala ${width}`).toBeLessThanOrEqual(width)
  }
})

test('teclado mantém foco na aba ativada da biblioteca', async({page})=>{
  await page.route('**/api/state',route=>route.fulfill({json:studio}))
  await page.goto(studioURL)
  const tab=page.getByRole('button',{name:/^Playlists/})
  await tab.focus()
  await page.keyboard.press('Enter')
  await expect(tab).toBeFocused({timeout:1000})
})

test('menu de ações da faixa cabe dentro dos detalhes em janela baixa', async({page})=>{
  await page.setViewportSize({width:660,height:525})
  await page.route('**/api/state',route=>route.fulfill({json:studio}))
  await page.goto(studioURL)
  await page.locator('.demo-row .row-menu summary').click()
  await page.getByRole('button',{name:'Versões e detalhes',exact:true}).click()
  const details=page.locator('#dialog')
  await details.locator('.row-menu summary').last().click()
  const menu=details.locator('.row-menu[open] .row-menu-items')
  await expect(menu).toBeVisible()
  await expect.poll(async()=>{
    return menu.evaluate(el=>{
      const dialog=el.closest('dialog')!
      const menuRect=el.getBoundingClientRect()
      const dialogRect=dialog.getBoundingClientRect()
      return menuRect.bottom<=dialogRect.bottom&&menuRect.top>=dialogRect.top&&menuRect.left>=dialogRect.left
    })
  },{timeout:1000}).toBe(true)
})

test('falha ao buscar eventos antigos mantém a lista atual e permite tentar novamente', async({page})=>{
  const share={id:roomId,recipient:'Ouvinte de teste',status:'active',created:'2026-01-01T00:00:00Z'}
  await page.route('**/api/state',route=>route.fulfill({json:{...studio,shares:[share]}}))
  let pages=0
  await page.route('**/api/events',route=>{
    if(!route.request().postDataJSON().before){
      return route.fulfill({json:{events:[{id:300,kind:'play',at:'2026-01-01T12:30:00Z'}],nextBefore:300}})
    }
    if(++pages===1)return route.fulfill({status:502,json:{error:'Distribuição indisponível'}})
    return route.fulfill({json:{events:[{id:299,kind:'session_opened',at:'2026-01-01T12:25:00Z'}],nextBefore:null}})
  })
  await page.goto(studioURL+'/#historico')
  const origin=page.getByRole('button',{name:'Origem',exact:true})
  await origin.click()
  await page.getByRole('option',{name:/Ouvinte de teste/}).click()
  const play=page.getByText('Reprodução autorizada',{exact:true})
  await expect(play).toBeVisible()
  await page.getByRole('button',{name:'Eventos anteriores'}).click()
  await expect(page.getByText('Distribuição indisponível',{exact:true})).toBeVisible()
  await expect(play).toBeVisible({timeout:1000})
  await page.getByRole('button',{name:'Eventos anteriores'}).click()
  await expect(page.getByText('Sessão iniciada',{exact:true})).toBeVisible()
  await expect(play).toBeVisible()
})

test('títulos longos cabem nos detalhes e na importação de uma versão', async({page})=>{
  const demo={...studio.demos[0],title:'NomeDaFaixa'.repeat(15)}
  await page.setViewportSize({width:360,height:420})
  await page.route('**/api/state',route=>route.fulfill({json:{...studio,demos:[demo]}}))
  await page.goto(studioURL)
  await page.locator('.demo-row .row-menu summary').click()
  await page.getByRole('button',{name:'Versões e detalhes',exact:true}).click()
  const dialog=page.locator('#dialog')
  const horizontal=()=>dialog.evaluate(el=>el.scrollWidth-el.clientWidth)
  expect(await horizontal()).toBe(0)
  await dialog.getByRole('button',{name:'Nova versão',exact:true}).click()
  expect(await horizontal()).toBe(0)
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click()
  await expect(dialog).toBeHidden()
})

test('atalho da biblioteca busca e aplica a versão principal em uma lista longa', async({page})=>{
  await page.setViewportSize({width:360,height:420})
  const demo=studio.demos[0]
  const mixes=Array.from({length:20},(_,i)=>({...studio.versions[0],id:'mix-'+i,label:'Mix '+(i+1)}))
  let chosen=''
  await page.route('**/api/state',route=>route.fulfill({json:{
    ...studio,demos:[{...demo,primary_version_id:chosen}],versions:mixes,
  }}))
  await page.route('**/api/primary-version',route=>{
    const body=route.request().postDataJSON()
    expect(body.demo).toBe(demo.id)
    chosen=body.version
    return route.fulfill({json:{id:chosen}})
  })
  await page.goto(studioURL)
  const trigger=page.getByRole('button',{name:/Escolher versão principal/})
  await trigger.click()
  const dialog=page.locator('#dialog')
  const content=dialog.locator('.modal-content')
  await expect(dialog.getByRole('button',{name:'Fechar',exact:true})).toBeInViewport()
  expect(await content.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true)
  await dialog.getByRole('searchbox',{name:'Buscar versão'}).fill('Mix 19')
  await expect(dialog.getByRole('listitem')).toHaveCount(1)
  await dialog.getByRole('button',{name:'Usar Mix 19 como principal'}).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toHaveAccessibleName(/atual Mix 19/)
  expect(chosen).toBe('mix-18')
  await page.reload()
  await expect(trigger).toHaveAccessibleName(/atual Mix 19/)
  await expect(page.locator('.demo-row [data-act="share-track"]')).toHaveAttribute('data-id','mix-18')
})
