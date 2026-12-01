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

test('player expandido busca na waveform, troca de versão e mantém a reprodução ao navegar', async({page})=>{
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
  const media=page.locator('#listen audio')
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
  await page.getByRole('button',{name:'Forma de onda'}).click()
  const seek=page.getByRole('slider',{name:'Buscar na forma de onda'})
  await expect(seek).toBeEnabled()
  await expect(page.locator('#studio-wave').locator('canvas').first()).toBeVisible()
  const box=await seek.boundingBox()
  expect(box).toBeTruthy()
  await page.mouse.move(box!.x+box!.width*.3,box!.y+box!.height/2)
  await page.mouse.down()
  await page.mouse.move(box!.x+box!.width*.65,box!.y+box!.height/2,{steps:5})
  await page.mouse.up()
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(6)
  await page.getByRole('button',{name:'Histórico',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Histórico',exact:true})).toBeVisible()
  await expect.poll(()=>media.evaluate(a=>(a as HTMLAudioElement).paused)).toBe(false)
  await page.goBack()
  await expect(page.getByRole('heading',{name:'Demos',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Versão para ouvir'}).click()
  await page.getByRole('option',{name:'Mix 2',exact:true}).click()
  await expect(media).toHaveAttribute('src','/api/preview/'+second)
  await expect(page.locator('audio')).toHaveCount(1)
})

test('estúdio e sala preservam a largura nas seis resoluções do briefing', async({page})=>{
  await page.route('**/api/state',route=>route.fulfill({json:studio}))
  await page.route('**/api/rooms/'+roomId,route=>route.fulfill({json:{
    recipient:'Convidado sintético',remaining:2,allowSeek:true,expiresAt:null,tracks:[track],
  }}))
  for(const [width,height] of lengths){
    await page.setViewportSize({width,height})
    await page.goto(studioURL)
    await expect(page.getByRole('heading',{name:'Demos',exact:true})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),`estúdio ${width}`).toBe(width)
    await page.goto('/listen/'+roomId)
    await expect(page.getByRole('heading',{name:track.title,exact:true})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),`sala ${width}`).toBe(width)
  }
})
