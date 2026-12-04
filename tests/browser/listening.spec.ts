import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

const studioURL = process.env.OPENWAVES_STUDIO_URL || 'http://localhost:8765'

function compose(...args: string[]) {
  const wsl = process.platform === 'win32' && spawnSync('docker', ['version'], { stdio: 'ignore', timeout: 5000 }).status !== 0
  return execFileSync(wsl ? 'wsl' : 'docker', [...(wsl ? ['--','docker'] : []), 'compose', ...args], {
    maxBuffer: 35*1024*1024, windowsHide: true, timeout:30000, stdio: ['ignore','pipe','pipe'],
  })
}

test('publicação marcada, acesso com código, reprodução e retomada sem consumo duplicado', async ({ page }) => {
  test.setTimeout(150_000)
  const label = 'Faixa sintética '+randomUUID().slice(0,8)
  const login = compose('exec','-T','studio','cat','/data/admin-login.txt').toString().trim()
  const audio = compose('exec','-T','studio','python3','-c', [
    'from pathlib import Path',
    'from audio.synthetic import synthesize',
    'import sys, tempfile',
    'with tempfile.TemporaryDirectory() as folder:',
    '    path=Path(folder)/"synthetic.wav"',
    '    synthesize(path)',
    '    sys.stdout.buffer.write(path.read_bytes())',
  ].join('\n'))

  await page.goto(studioURL)
  await page.getByLabel('Credencial do estúdio').fill(login)
  await page.getByRole('button',{name:'Entrar',exact:true}).click()
  await page.getByRole('button',{name:'Importar faixa'}).click()
  await page.getByLabel('Título',{exact:true}).fill(label)
  await page.locator('[name=label]').fill('v1')
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.wav',mimeType:'audio/wav',buffer:audio})
  await page.locator('dialog button.primary').click()
  const title = page.getByRole('button',{name:label,exact:true})
  await expect(title).toBeVisible({timeout:25000})
  await expect(page.locator('#listen-title')).toHaveText(label)
  await title.click()
  await expect.poll(()=>page.locator('#listen [data-preview-active]').evaluate(a=>(a as HTMLAudioElement).currentTime),{timeout:15000}).toBeGreaterThan(0)
  const previewPath = await page.locator('#listen [data-preview-active]').getAttribute('src')
  const range = await page.request.get(studioURL+previewPath,{headers:{Range:'bytes=0-7'}})
  expect(range.status()).toBe(206)
  expect((await range.body()).length).toBe(8)
  const anonymous = await page.context().browser()!.newContext()
  try {expect((await anonymous.request.get(studioURL+previewPath)).status()).toBe(401)}
  finally {await anonymous.close()}
  await page.getByRole('button',{name:'Fechar player'}).click()

  await page.getByRole('button',{name:'Destinatários',exact:true}).click()
  await page.getByRole('button',{name:'Adicionar destinatário'}).click()
  const recipient='Teste '+label.slice(-8)
  await page.getByLabel('Nome').fill(recipient)
  await page.locator('dialog button.primary').click()
  await expect(page.getByText(recipient,{exact:true})).toBeVisible()

  await page.getByRole('button',{name:'Faixas',exact:true}).click()
  await page.locator('.demo-row').filter({hasText:label}).locator('.row-menu > summary').click()
  await page.locator('.demo-row').filter({hasText:label}).getByRole('button',{name:'Compartilhar'}).click()
  await expect(page.getByRole('dialog',{name:'Compartilhar faixa'}).getByText(label+' · v1',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Destinatário',exact:true}).click()
  await page.getByRole('option',{name:recipient,exact:true}).click()
  await page.getByRole('button',{name:'Continuar'}).click()
  await page.getByRole('radio',{name:'Convite individual',exact:true}).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio',{name:'Convite com código fixo',exact:true})).toBeChecked()
  await page.getByText('Ajustar validade e limites',{exact:true}).click()
  await page.locator('[name=maxPlays]').fill('1')
  await page.getByRole('button',{name:'Continuar'}).click()
  await expect(page.getByLabel('Código fixo (opcional)',{exact:true})).toBeEmpty()
  await page.getByRole('button',{name:'Marcar, validar e publicar'}).click()
  await expect(page.locator('#share-url')).toBeVisible({timeout:45000})
  const invite = await page.locator('#share-url').inputValue()
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:studioURL})
  await page.getByRole('button',{name:'Copiar link',exact:true}).click()
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(invite)
  const inviteCode = await page.getByLabel('Código do convite',{exact:true}).inputValue()
  await page.getByRole('button',{name:'Copiar código',exact:true}).click()
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(inviteCode)
  const accessCode = await page.getByLabel('Código fixo',{exact:true}).inputValue()
  expect(accessCode).toMatch(/^[A-F0-9]{20}$/)
  await page.getByRole('button',{name:'Copiar código fixo',exact:true}).click()
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(accessCode)
  const guest = await page.context().newPage()
  const listener = new URL(invite)
  expect(listener.pathname).toMatch(new RegExp('^/listen/faixa-sintetica-'+label.slice(-8)+'-[a-f0-9]{6}$'))
  expect(listener.hash).toMatch(/^#[a-f0-9]{64}$/)
  await guest.goto(listener.origin+'/cookies')
  await guest.getByRole('button',{name:'Permitir medição',exact:true}).click()
  await guest.getByRole('link',{name:'Voltar aos convites',exact:true}).click()
  await guest.getByLabel('Link ou código do convite').fill(inviteCode.toLowerCase())
  await guest.getByRole('button',{name:'Abrir convite'}).click()
  await expect(guest).toHaveURL(listener.origin+listener.pathname)
  await guest.getByLabel('Código fixo').fill(accessCode)
  await guest.getByRole('button',{name:'Confirmar código'}).click()
  await expect(guest.getByRole('heading',{name:label,exact:true})).toBeVisible()
  expect(await guest.evaluate(()=>location.hash)).toBe('')
  await expect(guest.locator('.details')).toContainText('Reproduções disponíveis1')
  const [segment] = await Promise.all([
    guest.waitForResponse(r=>/\/seg00000\.ts$/.test(r.url()) && r.ok(),{timeout:22000}),
    guest.getByRole('button',{name:'Reproduzir',exact:true}).click(),
  ])
  await expect.poll(()=>guest.locator('audio').evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(1.5)
  await expect(guest.locator('.details')).toContainText('Reproduções disponíveis0')
  await guest.getByRole('button',{name:'Pausar',exact:true}).click()

  await page.getByRole('button',{name:'Fechar',exact:true}).click()
  const trackRow=page.locator('.demo-row').filter({hasText:label})
  await trackRow.locator('.row-menu > summary').click()
  await trackRow.getByRole('button',{name:'Editar faixa'}).click()
  await page.getByLabel('Título',{exact:true}).fill(label+' (revisada)')
  await page.getByLabel('Descrição (opcional)').fill('Ajuste de catálogo após a publicação.')
  await page.getByRole('button',{name:'Salvar alterações'}).click()
  await expect(trackRow).toContainText(label+' (revisada)')

  await page.getByRole('button',{name:'Destinatários',exact:true}).click()
  const recipientRow=page.locator('.record').filter({hasText:recipient})
  await recipientRow.locator('.row-menu > summary').click()
  await recipientRow.getByRole('button',{name:'Editar destinatário'}).click()
  await page.getByLabel('Nome ou identificação').fill(recipient+' revisado')
  await page.getByLabel('E-mail (opcional)').fill('alterado@example.test')
  await page.getByRole('button',{name:'Salvar alterações'}).click()
  await expect(recipientRow).toContainText('alterado@example.test')

  await page.getByRole('button',{name:'Compartilhamentos',exact:true}).click()
  await page.locator('.record').filter({hasText:recipient}).locator('[data-act="share-detail"]').click()
  await page.getByRole('button',{name:'Ver link e código',exact:true}).click()
  await expect(page.locator('#share-url')).toHaveValue(invite)
  await expect(page.getByLabel('Código do convite',{exact:true})).toHaveValue(inviteCode)
  await expect(page.getByLabel('Código fixo',{exact:true})).toHaveValue(accessCode)

  // Leave the player first so the fragment link opens a new document.
  await guest.goto('about:blank')
  await guest.goto(invite)
  await expect(guest.getByRole('heading',{name:label,exact:true})).toBeVisible()
  const resume=guest.getByRole('button',{name:/^(Reproduzir|Retomar)$/})
  await expect(resume).toBeEnabled()
  await resume.click()
  await expect.poll(()=>guest.locator('audio').evaluate(a=>(a as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
  await expect(guest.locator('.details')).toContainText('Reproduções disponíveis0')

  await page.getByRole('button',{name:'Fechar',exact:true}).click()
  const evidence = compose('exec','-T','studio','python3','-c', [
    'from pathlib import Path',
    'from audio.pipeline import ENGINE, decode, payload_id',
    'from studio.store import Store',
    'import sys, tempfile',
    'home = Path("/data")',
    'store = Store(home)',
    'share = store.one("SELECT share_id FROM share_public_aliases WHERE alias=?", (sys.argv[1],))["share_id"]',
    'version = store.one("SELECT v.id, v.suffix FROM versions v JOIN share_tracks t ON t.version_id=v.id WHERE t.share_id=?", (share,))',
    'with tempfile.TemporaryDirectory() as folder:',
    '    pcm, marked = Path(folder)/"pcm.wav", Path(folder)/"marked.wav"',
    '    keys = home/"keys"',
    '    decode(home/"originals"/(version["id"]+version["suffix"]), pcm)',
    '    ENGINE.embed(pcm, marked, keys/"audiowmark.key", payload_id(keys, version["id"], share), 10)',
    '    sys.stdout.buffer.write(marked.read_bytes())',
  ].join('\n'),listener.pathname.split('/').at(-1)!)
  await page.getByRole('button',{name:'Rastreamento',exact:true}).click()
  await page.locator('input[type=file]').setInputFiles({name:'evidence.wav',mimeType:'audio/wav',buffer:evidence})
  await page.getByRole('button',{name:'Analisar arquivo'}).click()
  const report = page.locator('.report')
  await expect(report.getByRole('heading',{name:'Correspondência válida'})).toBeVisible({timeout:25000})
  await expect(report.getByText(recipient,{exact:true})).toBeVisible()

  await page.getByRole('button',{name:'Compartilhamentos',exact:true}).click()
  await page.locator('.record').filter({hasText:recipient}).locator('[data-act="share-detail"]').click()
  await page.getByRole('dialog').locator('.row-menu > summary').click()
  await page.getByRole('button',{name:'Revogar',exact:true}).click()
  await page.locator('[data-act=do-revoke]').click()
  await expect.poll(async()=>(await guest.request.get(segment.url())).status()).toBe(403)
  await page.locator('.record').filter({hasText:recipient}).locator('[data-act="share-detail"]').click()
  await page.getByRole('button',{name:'Ver atividade',exact:true}).click()
  await expect(page.getByText('Clique em pausar',{exact:true})).toBeVisible()
  await expect(page.getByText('Tempo reportado pelo player',{exact:true}).locator('..').locator('dd')).toHaveText(/^[1-9]\d* s$/)
})

test('a entrada cabe em uma tela móvel e aceita link ou código',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await expect(page.getByRole('link',{name:'Voltar ao Estúdio'})).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Encontrar um convite no Estúdio'})).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'Compartilhamento privado',exact:true})).toBeVisible()
  await expect(page.locator('.cover img')).toBeVisible()
  await expect(page.locator('.cover figcaption')).toHaveCount(0)
  await page.getByLabel('Link ou código do convite').fill('link incompleto')
  await page.getByRole('button',{name:'Abrir convite'}).click()
  await expect(page.getByRole('alert')).toContainText('código de 16 caracteres')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('publica a política e permite habilitar, salvar e retirar a permissão de medição',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await page.getByRole('link',{name:'Privacidade',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Privacidade',exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'play@sunse7.com.br',exact:true}).first()).toHaveAttribute('href','mailto:play@sunse7.com.br')
  await page.getByRole('link',{name:'Cookies',exact:true}).click()
  await expect(page.getByText('Medição opcional desativada neste navegador.')).toBeVisible()
  await page.getByRole('button',{name:'Permitir medição',exact:true}).click()
  await page.reload()
  await expect(page.getByText('Medição opcional ativada neste navegador.')).toBeVisible()
  await page.getByRole('button',{name:'Somente essenciais',exact:true}).click()
  await page.reload()
  await expect(page.getByText('Medição opcional desativada neste navegador.')).toBeVisible()
  await page.getByRole('link',{name:'Termos',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Termos',exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('recarregar antes de confirmar o acesso mantém o convite',async({page})=>{
  const id='faixa-sintetica-9aaa07'
  const token='f'.repeat(64)
  const path='/api/rooms/'+id
  await page.route('**'+path,route=>route.fulfill({status:401,json:{error:'session_required'}}))
  await page.route('**'+path+'/inspect',route=>{
    expect(route.request().postDataJSON()).toEqual({token})
    return route.fulfill({json:{mode:'code',remaining:2,allowSeek:true}})
  })
  await page.goto('/listen/'+id+'#'+token)
  await expect(page.getByLabel('Código fixo',{exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'Voltar',exact:true})).toHaveAttribute('href','/')
  expect(await page.evaluate(()=>location.hash)).toBe('')
  await page.reload()
  await expect(page.getByLabel('Código fixo',{exact:true})).toBeVisible({timeout:1500})
})

test('sessão de ouvinte mantém saída e omite atalhos do estúdio',async({page})=>{
  const id=randomUUID()
  await page.route('**/api/rooms/'+id,route=>route.fulfill({json:{tracks:[],allowSeek:true}}))
  await page.goto('/listen/'+id)
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'Voltar ao Estúdio'})).toHaveCount(0)
})

test('menu do estúdio funciona no celular e acompanha a largura da tela', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const login = compose('exec','-T','studio','cat','/data/admin-login.txt').toString().trim()
  await page.goto(studioURL)
  await page.getByLabel('Credencial do estúdio').fill(login)
  await page.getByRole('button',{name:'Entrar',exact:true}).click()
  const trigger = page.getByRole('button',{name:'Menu',exact:true})
  await trigger.click()
  const drawer = page.getByRole('dialog',{name:'Menu do estúdio'})
  await expect(drawer.getByRole('button',{name:'Faixas',exact:true})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await drawer.getByRole('button',{name:'Histórico',exact:true}).click()
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('heading',{name:'Histórico',exact:true})).toBeFocused()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await trigger.click()
  await page.setViewportSize({width:1100,height:760})
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('navigation',{name:'Painel'}).getByRole('button',{name:'Histórico'})).toHaveAttribute('aria-current','page')
})

test('controles do estúdio usam tema próprio e funcionam com teclado', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const demo = {id:'demo-test',title:'Demo de interface',archived:0,description:''}
  const version = {id:'version-test',demo_id:demo.id,label:'v1',duration:84}
  await page.route('**/api/state',route=>route.fulfill({json:{
    settings:{brand:'SUNSE7'},csrf:'test',demos:[demo],versions:[version],
    playlists:[],playlistItems:[],shares:[],history:[],recipients:[{id:'test',name:'Destinatário de interface'}],
  }}))
  await page.goto(studioURL)
  await page.getByRole('button',{name:'Importar faixa'}).click()
  const file = page.locator('input[type=file]')
  await file.setInputFiles({name:'ensaio.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture')})
  await expect(page.locator('.file-name')).toHaveText('ensaio.wav')
  await expect(page.getByLabel('Título',{exact:true})).toHaveValue('ensaio')
  await page.getByRole('button',{name:'Fechar',exact:true}).click()
  await page.locator('.demo-row').locator('.row-menu > summary').click()
  await page.locator('.demo-row').getByRole('button',{name:'Compartilhar'}).click()
  const recipient = page.getByRole('button',{name:'Destinatário',exact:true})
  await recipient.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('option',{name:'Destinatário de interface'})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(recipient).toBeFocused()
  await page.getByRole('button',{name:'Continuar'}).click()
  await page.getByRole('radio',{name:'Convite individual',exact:true}).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio',{name:'Código por e-mail',exact:true})).toBeChecked()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
