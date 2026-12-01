import { expect, test } from '@playwright/test'

const studioURL = process.env.OPENWAVES_STUDIO_URL || 'http://localhost:8765'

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
  await page.locator('.demo-row').getByRole('button', { name: 'Compartilhar' }).click()
  const wizard = page.getByRole('dialog', { name: 'Criar convite' })
  const step = (name: string) => wizard.locator('[data-share-step="' + name + '"]')
  const next = wizard.getByRole('button', { name: 'Continuar' })
  const back = wizard.getByRole('button', { name: 'Voltar', exact: true })
  await expect(step('content')).toBeVisible()
  const selection = wizard.getByRole('checkbox', { name: 'Margem · v1.2' })
  await expect(selection).toBeChecked()
  await selection.uncheck()
  await next.click()
  await expect(wizard.getByRole('alert')).toContainText('Selecione pelo menos uma versão')
  await selection.check()
  await next.click()
  await expect(step('recipient')).toBeVisible()
  await wizard.getByLabel('Nome ou identificação').fill('Convidada de teste')
  await wizard.getByLabel('E-mail (opcional)').fill('guest@example.test')
  await wizard.getByRole('button', { name: 'Cadastrar e selecionar' }).click()
  const recipient = wizard.locator('select[name=recipient]')
  await expect(recipient).toHaveValue('recipient')
  await back.click()
  await expect(selection).toBeChecked()
  await next.click()
  await expect(recipient).toHaveValue('recipient')
  await next.click()

  await expect(step('access')).toBeVisible()
  await wizard.getByRole('radio', { name: 'Entrar com Google', exact: true }).check()
  await expect(step('access')).toContainText('guest@example.test')
  await wizard.getByRole('radio', { name: 'Link e código', exact: true }).check()
  await wizard.getByText('Ajustar validade e limites').click()
  await wizard.getByLabel('Limite de reproduções').fill('2')
  await next.click()
  await expect(step('review')).toBeVisible()
  await expect(step('review')).toContainText('Convidada de teste')
  await expect(step('review')).toContainText('2 reproduções')
  const code = wizard.getByLabel('Código a fornecer ao destinatário')
  await code.fill('codigo-de-teste')
  await back.click()
  await expect(wizard.getByRole('radio', { name: 'Link e código', exact: true })).toBeChecked()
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
