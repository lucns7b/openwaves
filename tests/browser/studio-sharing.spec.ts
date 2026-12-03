import { expect, test } from '@playwright/test'

const studioURL = process.env.OPENWAVES_STUDIO_URL || 'http://localhost:8765'

test('gera uma cópia por destino e mostra o download no registro', async ({page})=>{
  const track={id:'track',title:'Margem',archived:0}
  const version={id:'version',demo_id:track.id,label:'v1',duration:82}
  const copies: Array<{id:string,title:string,label:string,destination:string,created:string}>=[]
  const copyURL=/\/api\/marked-copies\/[^/]+\/download$/
  await page.route('**/api/state',route=>route.fulfill({json:{
    csrf:'fixture',settings:{brand:'SUNSE7'},demos:[track],versions:[version],
    playlists:[],playlistItems:[],recipients:[],shares:[],shareTracks:[],history:[],
  }}))
  await page.route('**/api/marked-copies',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{items:copies,next:null}})
    const data=route.request().postDataJSON()
    expect(data.version).toBe(version.id)
    copies.push({id:data.id,destination:data.destination,title:track.title,label:version.label,created:new Date().toISOString()})
    return route.fulfill({json:{id:data.id,status:'processing'}})
  })
  await page.route('**/api/marked-copies/*/status',route=>route.fulfill({json:{id:copies[0].id,status:'ready'}}))
  await page.goto(studioURL)
  await page.locator('.demo-row .row-menu > summary').click()
  await page.getByRole('button',{name:'Gerar cópia rastreável'}).click()
  const dialog=page.locator('#dialog')
  await dialog.getByLabel('Destino').fill('SoundCloud')
  await dialog.getByRole('button',{name:'Gerar cópia WAV'}).click()
  await expect(dialog.getByRole('heading',{name:'Cópia pronta'})).toBeVisible()
  await expect(dialog.getByRole('link',{name:'Baixar WAV'})).toHaveAttribute('href',copyURL)
  await dialog.getByRole('button',{name:'Ver cópias rastreáveis'}).click()
  await expect(dialog.getByText('SoundCloud',{exact:true})).toBeVisible()
  await expect(dialog.getByRole('link',{name:'Baixar WAV'})).toHaveAttribute('href',copyURL)
})

test('organiza as ações por item e permite editar sem sair da biblioteca', async ({ page }) => {
  const track={id:'track',title:'Margem',description:'',archived:0}
  const archived={id:'archived',title:'Horizonte',description:'',archived:1}
  const recipient={id:'recipient',name:'Ouvinte',email:'old@example.test'}
  const invite={id:'invite',recipient_id:recipient.id,recipient:recipient.name,status:'active',mode:'link',
    created:'2026-11-30T12:00:00Z',expires_at:'2034-11-30T12:00:00Z',session_minutes:60,max_sessions:1,allow_seek:1}
  await page.route('**/api/state',route=>route.fulfill({json:{
    csrf:'fixture',settings:{brand:'SUNSE7'},demos:[track,archived],
    versions:[{id:'v1',demo_id:track.id,label:'v1',duration:30},{id:'v2',demo_id:archived.id,label:'v1',duration:35}],
    playlists:[{id:'playlist',title:'Ensaio'}],playlistItems:[{playlist_id:'playlist',demo_id:track.id}],
    recipients:[recipient],shares:[invite],shareTracks:[{share_id:invite.id,version_id:'v1'}],history:[],
  }}))
  await page.route('**/api/track-edit',route=>{
    Object.assign(track,route.request().postDataJSON())
    return route.fulfill({json:{id:track.id}})
  })
  await page.route('**/api/recipient-edit',route=>{
    Object.assign(recipient,route.request().postDataJSON())
    return route.fulfill({json:{id:recipient.id}})
  })
  const invitePath='/listen/share-fixture'
  const inviteURL=new URL(invitePath,studioURL).href
  await page.route('**/api/link',route=>route.fulfill({json:{url:inviteURL}}))
  await page.context().route('**'+invitePath,route=>route.fulfill({body:'Convite de teste'}))

  await page.goto(studioURL)
  const dialog=page.locator('#dialog')
  const summary=(list: ReturnType<typeof page.locator>)=>list.locator('.row-menu > summary')
  await page.getByRole('button',{name:'Privacidade e termos'}).click()
  await expect(dialog.getByRole('link')).toHaveText(['Privacidade','Cookies','Termos'])
  await dialog.getByRole('button',{name:'Fechar'}).click()

  const row=page.locator('.demo-row').filter({hasText:track.title})
  await expect(row.getByRole('button',{name:'Compartilhar'})).toBeHidden()
  await summary(row).click()
  await expect(row.getByRole('button',{name:'Compartilhar'})).toBeVisible()
  await row.getByRole('button',{name:'Editar faixa'}).click()
  await dialog.getByLabel('Título').fill('Margem final')
  await dialog.getByRole('button',{name:'Salvar alterações'}).click()
  await expect(row).toContainText('Margem final')

  await page.getByRole('button',{name:/^Arquivadas/}).click()
  const archivedRow=page.locator('.demo-row').filter({hasText:archived.title})
  await summary(archivedRow).click()
  await expect(archivedRow.getByRole('button',{name:'Restaurar faixa'})).toBeVisible()
  await page.getByRole('button',{name:/^Playlists/}).click()
  const playlist=page.locator('.record').filter({hasText:'Ensaio'})
  await expect(playlist.getByRole('button',{name:'Compartilhar'})).toBeHidden()
  await summary(playlist).click()
  for(const action of ['Editar playlist','Capa da playlist','Compartilhar','Excluir…']){
    await expect(playlist.getByRole('button',{name:action,exact:true})).toBeVisible()
  }
  await playlist.getByRole('button',{name:'Ensaio',exact:true}).click()
  await expect(dialog.getByRole('button',{name:'Margem final',exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Fechar'}).click()

  await page.getByRole('button',{name:'Destinatários',exact:true}).click()
  const person=page.locator('.record').filter({hasText:recipient.name})
  await summary(person).click()
  await person.getByRole('button',{name:'Editar destinatário'}).click()
  await dialog.getByLabel('E-mail (opcional)').fill('new@example.test')
  await dialog.getByRole('button',{name:'Salvar alterações'}).click()
  await expect(person).toContainText('new@example.test')

  await page.getByRole('button',{name:'Compartilhamentos',exact:true}).click()
  await page.locator('[data-act="share-detail"]').click()
  await expect(dialog.getByRole('button',{name:'Margem final · v1',exact:true})).toBeVisible()
  const footer=dialog.locator('.modal-footer')
  await expect(footer.getByRole('button',{name:'Ver atividade'})).toBeVisible()
  await expect(footer.getByRole('button',{name:'Ver link e código'})).toBeVisible()
  const popup=page.waitForEvent('popup')
  await footer.getByRole('button',{name:'Abrir convite'}).click()
  await expect(await popup).toHaveURL(inviteURL)

  await page.setViewportSize({width:390,height:760})
  await summary(footer).click()
  const action=await footer.getByRole('button',{name:'Revogar',exact:true}).boundingBox()
  expect(action?.x).toBeGreaterThan(0)
  expect(action!.x+action!.width).toBeLessThanOrEqual(390)
})

test('mostra métricas do convite e revela a conexão somente ao abrir os detalhes',async({page})=>{
  const invite={id:'fixture-invite',recipient:'Ouvinte de teste',status:'active',mode:'code',created:'2026-11-30T12:00:00Z',
    expires_at:'2034-11-30T12:00:00Z',session_minutes:60,max_sessions:1,allow_seek:1}
  await page.route('**/api/state',route=>route.fulfill({json:{settings:{brand:'SUNSE7'},csrf:'fixture',
    demos:[],versions:[],playlists:[],playlistItems:[],shares:[invite],shareTracks:[],history:[],recipients:[]}}))
  await page.route('**/api/events',route=>{
    expect(route.request().postDataJSON()).toEqual({id:invite.id})
    return route.fulfill({json:{events:[{id:1,kind:'session_opened',at:'2026-11-30T15:30:02Z',
      accessMethod:'invite_code',loginMethod:'fixed',ip:'203.0.113.8',country:'BR',region:'SP'}],
      summary:{linkAccesses:2,inviteCodeAccesses:3,sessions:1,listenedSeconds:64},nextBefore:null}})
  })
  await page.goto(studioURL)
  await page.getByRole('button',{name:'Compartilhamentos',exact:true}).click()
  await page.locator('[data-act="share-detail"]').click()
  await page.getByRole('button',{name:'Ver atividade',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Atividade do convite',exact:true})).toBeVisible()
  await expect(page.getByText('1 min 4 s',{exact:true})).toBeVisible()
  await expect(page.getByText('203.0.113.8',{exact:true})).toBeHidden()
  await page.getByText('Dados da conexão',{exact:true}).click()
  await expect(page.getByText('203.0.113.8',{exact:true})).toBeVisible()
  await expect(page.getByText('SP, Brasil',{exact:true})).toBeVisible()
})

test('pagina o catálogo e mantém a seleção e a busca ao trocar de página', async ({ page }) => {
  const demos = Array.from({length: 105}, (_, i) => ({ id: 'demo'+i, title: 'Faixa '+i, archived: 0 }))
  const versions = demos.map(demo => ({ id: 'version-'+demo.id, demo_id: demo.id, label: 'v1', duration: 30 }))
  await page.route('**/api/state', route => route.fulfill({ json: {
    settings: { brand: 'SUNSE7' }, csrf: 'fixture', demos, versions,
    playlists: [], playlistItems: [], shares: [], history: [], recipients: [{ id: 'listener', name: 'Ouvinte' }],
  } }))
  await page.goto(studioURL)
  await expect(page.locator('.demo-row')).toHaveCount(50)
  await page.getByRole('button', {name:'Selecionar', exact:true}).click()
  await page.getByRole('checkbox', {name:'Selecionar Faixa 48 para a playlist', exact:true}).check()
  await page.getByRole('button', {name:'Próxima', exact:true}).click()
  await page.getByRole('checkbox', {name:'Selecionar Faixa 51 para a playlist', exact:true}).click({modifiers:['Shift']})
  await expect(page.getByText('4 itens selecionados')).toBeVisible()
  await page.getByRole('button', {name:'Selecionar tudo', exact:true}).click()
  await expect(page.getByText('105 itens selecionados')).toBeVisible()
  await page.getByRole('searchbox', {name:'Buscar por título'}).fill('Faixa 104')
  await expect(page.locator('.demo-row')).toHaveCount(1)
  await expect(page.getByText('1 item selecionado')).toBeVisible()

  await page.getByRole('button', {name:'Compartilhamentos'}).click()
  await page.getByRole('button', {name:'+ Criar convite'}).click()
  const wizard = page.getByRole('dialog', {name:'Criar convite'})
  await wizard.getByRole('radio',{name:'Faixa 0 · v1',exact:true}).check()
  await wizard.getByRole('button',{name:'Próxima'}).click()
  await expect(wizard.getByRole('radio')).toHaveCount(50)
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await expect(wizard.getByText('Faixa 0 · v1',{exact:true})).toBeVisible()
})

test('convite individual mantém sua faixa e seleção múltipla abre uma playlist', async ({ page }) => {
  const demos = ['Margem', 'Horizonte', 'Cascalho'].map((title, index) => ({ id: 'demo'+index, title, archived: 0 }))
  const versions = demos.map(demo => ({ id: 'version-'+demo.id, demo_id: demo.id, label: 'v1', duration: 84 }))
  await page.route('**/api/state', route => route.fulfill({ json: {
    settings: { brand: 'SUNSE7' }, csrf: 'fixture', demos, versions,
    playlists: [], playlistItems: [], shares: [], history: [], recipients: [{ id: 'listener', name: 'Ouvinte' }],
  } }))
  await page.goto(studioURL)
  await page.getByRole('button', { name:'Selecionar', exact:true }).click()
  await page.getByRole('checkbox', { name: 'Selecionar Horizonte para a playlist' }).check()
  await page.getByRole('checkbox', { name: 'Selecionar Margem para a playlist' }).check()
  await page.locator('.demo-row').filter({ hasText: 'Margem' }).locator('.row-menu > summary').click()
  await page.locator('.demo-row').filter({ hasText: 'Margem' }).getByRole('button', { name: 'Compartilhar', exact: true }).click()
  const single = page.getByRole('dialog', { name: 'Compartilhar faixa' })
  await expect(single.locator('.share-track-list li')).toHaveText(['Margem · v1'])
  await single.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('button', { name: 'Compartilhar playlist' }).click()
  const batch = page.getByRole('dialog', { name: 'Compartilhar playlist' })
  await expect(batch.locator('.share-track-list li')).toHaveText(['Horizonte · v1', 'Margem · v1'])
  await batch.getByRole('button', { name: 'Continuar' }).click()
  await batch.getByRole('button', { name: 'Continuar' }).click()
  await expect(batch.locator('.share-track-list li')).toHaveText(['Horizonte · v1', 'Margem · v1'])
})

test('convite mantém escolhas, cadastra destinatário e continua a publicação do mesmo rascunho', async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: studioURL })
  const demo = { id: 'demo', title: 'Margem', archived: 0 }
  const version = { id: 'version', demo_id: demo.id, label: 'v1.2', duration: 84 }
  const recipients: { id: string; name: string; email: string }[] = []
  const drafts: { id: string }[] = []
  const attempts: { id: string; code: string }[] = []
  const url = 'http://localhost:8787/listen/invite#isolated-fixture'

  await page.route('**/api/state', route => route.fulfill({ json: {
    settings: { brand: 'SUNSE7' }, csrf: 'fixture', demos: [demo], versions: [version],
    playlists: [], playlistItems: [], shares: [], history: [], recipients,
  } }))
  await page.route('**/api/recipient', route => {
    const recipient = { id: 'recipient', ...route.request().postDataJSON() }
    recipients.push(recipient)
    return route.fulfill({ json: { id: recipient.id } })
  })
  await page.route('**/api/share', route => {
    const data = route.request().postDataJSON()
    drafts.push({ ...data, id: data.id || 'draft' })
    return route.fulfill({ json: { id: drafts[0].id } })
  })
  let allowFailure!: () => void
  const publishing = new Promise<void>(resolve => { allowFailure = resolve })
  await page.route('**/api/publish', async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      await publishing
      await route.fulfill({ status: 503, json: { error: 'Distribuição temporariamente indisponível.' } })
    } else {
      await route.fulfill({ json: { url } })
    }
  })

  await page.goto(studioURL)
  await page.locator('.demo-row').locator('.row-menu > summary').click()
  await page.locator('.demo-row').getByRole('button', { name: 'Compartilhar' }).click()
  const wizard = page.getByRole('dialog', { name: 'Compartilhar faixa' })
  const step = (name: string) => wizard.locator('[data-share-step="' + name + '"]')
  const next = wizard.getByRole('button', { name: 'Continuar' })
  const back = wizard.getByRole('button', { name: 'Voltar', exact: true })
  await expect(step('content')).toHaveCount(0)
  await expect(step('recipient')).toBeVisible()
  await expect(wizard.getByText('Margem · v1.2',{exact:true})).toBeVisible()
  await wizard.getByLabel('Nome ou identificação').fill('Convidada de teste')
  await wizard.getByLabel('E-mail (opcional)').fill('guest@example.test')
  await wizard.getByRole('button', { name: 'Criar e continuar' }).click()
  await expect(step('access')).toBeVisible()
  await back.click()
  const recipient = wizard.locator('select[name=recipient]')
  await expect(recipient).toHaveValue('recipient')
  await next.click()

  await expect(step('access')).toBeVisible()
  await wizard.getByRole('radio', { name: 'Entrar com Google', exact: true }).check()
  await expect(step('access')).toContainText('guest@example.test')
  await wizard.getByRole('radio', { name: 'Convite com código fixo', exact: true }).check()
  await wizard.getByText('Ajustar validade e limites').click()
  await wizard.getByLabel('Limite de reproduções').fill('2')
  await next.click()
  await expect(step('review')).toBeVisible()
  await expect(step('review')).toContainText('Convidada de teste')
  await expect(step('review')).toContainText('2 reproduções')
  const code = wizard.getByLabel('Código fixo (opcional)',{exact:true})
  await code.fill('codigo-de-teste')
  await back.click()
  await expect(wizard.getByRole('radio', { name: 'Convite com código fixo', exact: true })).toBeChecked()
  await expect(wizard.getByLabel('Limite de reproduções')).toHaveValue('2')
  await next.click()
  await expect(code).toHaveValue('codigo-de-teste')

  const publish = wizard.getByRole('button', { name: 'Marcar, validar e publicar' })
  await publish.click()
  await expect(wizard.getByRole('status')).toContainText('Processando publicação')
  await expect(publish).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(wizard).toBeVisible()
  allowFailure()
  await expect(wizard.getByRole('alert')).toContainText('temporariamente indisponível')
  await wizard.getByRole('button', { name: 'Tentar publicar novamente' }).click()
  await expect(page.getByRole('dialog', { name: 'Convite publicado' })).toBeVisible()
  await expect(page.locator('#share-url')).toHaveValue(url)
  await expect(page.getByText('Convidada de teste', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Copiar link' }).click()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Link copiado')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)
  expect(recipients).toHaveLength(1)
  expect(drafts).toHaveLength(1)
  expect(drafts[0]).toMatchObject({ recipient: 'recipient', mode: 'code', versions: ['version'], maxPlays: '2' })
  expect(attempts).toEqual(Array(2).fill({ id: drafts[0].id, code: 'codigo-de-teste' }))
})

test('destinatário sem e-mail pode ser completado na etapa Acesso', async ({ page }) => {
  await page.route('**/api/state', route => route.fulfill({ json: {
    settings:{}, csrf:'fixture', demos:[{id:'demo',title:'Margem'}],
    versions:[{id:'version',demo_id:'demo',label:'v1'}], playlists:[], playlistItems:[], shares:[], history:[],
    recipients:[{id:'listener',name:'Ouvinte',email:''}],
  } }))
  let attempts=0
  await page.route('**/api/recipient-email', route => {
    expect(route.request().postDataJSON()).toEqual({id:'listener',email:'ouvinte@example.test'})
    return ++attempts===1 ? route.fulfill({status:503,json:{error:'Tente novamente.'}}) :
      route.fulfill({json:{id:'listener',email:'ouvinte@example.test'}})
  })
  await page.goto(studioURL)
  await page.locator('.demo-row').locator('.row-menu > summary').click()
  await page.locator('.demo-row').getByRole('button',{name:'Compartilhar',exact:true}).click()
  const wizard=page.getByRole('dialog',{name:'Compartilhar faixa'})
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await wizard.getByRole('radio',{name:'Código por e-mail',exact:true}).check()
  await wizard.getByLabel('E-mail do destinatário',{exact:true}).fill('ouvinte@example.test')
  await wizard.getByText('Ajustar validade e limites',{exact:true}).click()
  await wizard.getByLabel('Limite de reproduções').fill('3')
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await expect(wizard.getByRole('alert')).toContainText('Tente novamente.')
  await expect(wizard.getByLabel('E-mail do destinatário',{exact:true})).toHaveValue('ouvinte@example.test')
  await wizard.getByRole('button',{name:'Continuar'}).click()
  await expect(wizard.locator('[data-share-step="review"]')).toContainText('3 reproduções')
  await expect(wizard.locator('[data-share-step="review"]')).toContainText('ouvinte@example.test')
})

for(const workflow of ['convite','playlist']){
  test('importar primeira faixa retoma '+workflow, async ({page})=>{
    let imported=false
    await page.route('**/api/state', route=>route.fulfill({json:{
      settings:{},csrf:'fixture',demos:imported?[{id:'d',title:'Margem'}]:[],
      versions:imported?[{id:'v',demo_id:'d',label:'v1'}]:[],
      playlists:[],playlistItems:[],shares:[],history:[],recipients:[],
    }}))
    await page.route('**/api/import', route=>{imported=true;return route.fulfill({json:{id:'v'}})})
    await page.goto(studioURL)
    if(workflow==='convite'){
      await page.getByRole('button',{name:'Compartilhamentos',exact:true}).click()
      await page.getByRole('button',{name:'Criar convite'}).click()
    }else{
      await page.getByRole('button',{name:/^Playlists/}).click()
      await page.getByRole('button',{name:'Nova playlist'}).click()
    }
    await page.getByRole('dialog').getByRole('button',{name:'Importar faixa'}).click()
    await page.locator('input[type="file"]').setInputFiles({name:'Margem.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture')})
    await page.getByRole('button',{name:'Importar e continuar'}).click()
    if(workflow==='convite'){
      await expect(page.getByRole('dialog',{name:'Compartilhar faixa'}).getByText('Margem · v1',{exact:true})).toBeVisible()
    }else{
      await expect(page.getByRole('dialog',{name:'Nova playlist'}).getByRole('checkbox',{name:'Margem'})).toBeChecked()
    }
  })
}
