import { useEffect, useState } from 'react'
import { brand } from './brand'
import { playbackPreference, savePlaybackPreference } from './privacy-preferences'

const pages = { '/privacidade': 'Privacidade', '/cookies': 'Cookies', '/termos': 'Termos' } as const
type LegalPath = keyof typeof pages
const contact = <a href="mailto:play@sunse7.com.br">play@sunse7.com.br</a>

export function legalPath(path: string): LegalPath | null {
  const route = path.replace(/\/$/, '')
  return Object.hasOwn(pages, route) ? route as LegalPath : null
}

export function LegalLinks({ active, newTab = false }: { active?: LegalPath; newTab?: boolean }) {
  return <nav className="legal-links" aria-label="Privacidade e termos">
    {Object.entries(pages).map(([path, label]) => <a key={path} href={path}
      aria-current={active === path ? 'page' : undefined}
      target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener' : undefined}>{label}</a>)}
  </nav>
}

function Privacy() {
  return <>
    <section><h2>Quem é responsável</h2><p>O OpenWaves é responsável pelo tratamento de dados neste serviço. O canal para dúvidas e solicitações de privacidade é {contact}.</p></section>
    <section><h2>Dados que usamos</h2><ul>
      <li><strong>Convites e autenticação.</strong> O administrador pode cadastrar nome e e-mail do destinatário. Conforme o convite, validamos um código ou a conta Google associada ao e-mail autorizado. Para administradores, registramos entradas e saídas do Studio.</li>
      <li><strong>Registros de acesso e segurança.</strong> Registramos data e hora, abertura do convite, método de acesso, sessões, autorizações de reprodução e sinais como tentativas inválidas repetidas. Se a rede fornecer, o registro inclui IP, país e região aproximada. Esses dados ficam disponíveis a administradores autorizados.</li>
      <li><strong>Medição opcional.</strong> Com sua permissão, o player informa cliques para reproduzir ou pausar e a estimativa de tempo de escuta. Você pode mudar a escolha em <a href="/cookies#preferencias">preferências de cookies</a>.</li>
      <li><strong>Proteção das gravações.</strong> Uma cópia compartilhada pode conter uma marca associada ao convite para identificar a origem de um arquivo que venha a ser analisado.</li>
    </ul></section>
    <section><h2>Finalidades e bases legais</h2><p>Usamos os dados necessários para disponibilizar o acesso solicitado e administrar o compartilhamento. Usamos registros proporcionais com base no legítimo interesse em proteger o acervo, controlar limites e investigar incidentes. A medição opcional do player depende do seu consentimento. Obrigações legais aplicáveis também podem exigir tratamento ou conservação.</p></section>
    <section><h2>Fornecedores</h2><p>Usamos Cloudflare para conexão, segurança e acesso ao Studio, Google quando o login correspondente é escolhido, e Resend para entregar o código por e-mail quando essa modalidade está habilitada. Esses serviços podem processar dados fora do Brasil, conforme a infraestrutura e as regras aplicáveis à transferência.</p></section>
    <section><h2>Por quanto tempo</h2><p>O IP no Histórico de convites tem retenção padrão de sete dias. Os eventos da distribuição têm retenção padrão de 90 dias. O histórico do Studio também começa com 90 dias de retenção e pode ser ajustado pelo administrador. Dados do convite e da conta são mantidos pelo tempo necessário à administração, à segurança ou ao cumprimento de obrigações aplicáveis.</p></section>
    <section><h2>Seus direitos</h2><p>Pelo canal {contact}, você pode solicitar confirmação do tratamento, acesso, correção, informações sobre compartilhamento e, quando aplicável, anonimização, bloqueio, eliminação ou portabilidade. Você também pode se opor ao tratamento nos casos previstos em lei ou revogar a permissão de medição nas <a href="/cookies#preferencias">preferências</a>. Podemos pedir informações proporcionais para confirmar sua identidade. Você também pode procurar a ANPD.</p></section>
  </>
}

function Cookies() {
  const [allowed, setAllowed] = useState(playbackPreference)
  const [message, setMessage] = useState('')
  function choose(value: boolean) {
    const saved = savePlaybackPreference(value)
    setAllowed(playbackPreference())
    setMessage(saved ? '' : 'O navegador impediu salvar a preferência. Verifique as configurações de armazenamento do site.')
  }
  return <>
    <section id="preferencias"><h2>Preferências</h2><p>Você pode ouvir as faixas com os recursos essenciais. A medição opcional ajuda a entender o uso do player e registra ações de reprodução, pausa e tempo estimado de escuta.</p>
      <div className="preference-status" role="status">{message || (allowed === true ? 'Medição opcional ativada neste navegador.' : 'Medição opcional desativada neste navegador.')}</div>
      <div className="preference-actions"><button type="button" className="primary" onClick={() => choose(false)}>Somente essenciais</button>
        <button type="button" className="primary" onClick={() => choose(true)}>Permitir medição</button></div>
    </section>
    <section><h2>Cookies essenciais</h2><ul>
      <li><strong>Sessão do convite.</strong> Um cookie mantém o acesso à faixa durante a sessão autorizada. O prazo é definido no convite e limitado pela validade dele.</li>
      <li><strong>Login com Google.</strong> Um cookie temporário protege o retorno do Google durante a verificação do convite. Ele dura até dez minutos.</li>
      <li><strong>Studio.</strong> O login local mantém uma sessão de até oito horas, ou até 30 dias quando você escolhe permanecer conectado. O Studio remoto usa os <a href="https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/">cookies de autorização do Cloudflare Access</a>, conforme a configuração da sessão.</li>
      <li><strong>Segurança da conexão.</strong> O Cloudflare pode usar <a href="https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/">cookies para proteger o serviço</a> e verificar desafios de segurança.</li>
    </ul></section>
    <section><h2>Armazenamento no navegador</h2><p>O navegador guarda temporariamente o estado do convite, o retorno da autenticação e a posição do player para retomar a faixa. Sua escolha sobre medição fica salva no navegador por até 180 dias. O OpenWaves não instala cookies de publicidade.</p>
      <p>Você pode voltar a esta página para alterar a escolha. Apagar os dados do site ou bloquear os cookies essenciais pode encerrar a sessão e apagar a posição guardada.</p></section>
  </>
}

function Terms() {
  return <>
    <section><h2>Acesso por convite</h2><p>O OpenWaves permite ouvir gravações disponibilizadas para você. O responsável pelo compartilhamento pode definir validade, limite de reproduções e sessões simultâneas, exigir verificação ou revogar o convite.</p></section>
    <section><h2>Uso das gravações</h2><p>Use o conteúdo apenas para a finalidade autorizada por quem o compartilhou. Guarde o link e os códigos de forma privada. Qualquer publicação, redistribuição ou outro uso fora do convite depende de autorização dos titulares dos direitos, respeitadas as exceções legais.</p></section>
    <section><h2>Administradores do Studio</h2><p>Compartilhe apenas materiais que você tem autorização para disponibilizar. Use os registros de atividade para administrar o acesso e proteger as gravações e os dados dos destinatários.</p></section>
    <section><h2>Dúvidas e solicitações</h2><p>Fale com o OpenWaves em {contact}. Consulte também o <a href="/privacidade">aviso de privacidade</a>.</p></section>
  </>
}

export function LegalPage({ page }: { page: LegalPath }) {
  const title = pages[page]
  useEffect(() => {
    document.title = `${title} · ${brand.app}`
    if (page === '/cookies' && location.hash === '#preferencias') document.getElementById('preferencias')?.scrollIntoView()
  }, [page, title])
  return <div className="shell">
    <header className="site-header"><a className="brand" href="/">{brand.artist}</a><a className="text-button" href="/">Voltar aos convites</a></header>
    <main className="legal-page">
      <h1>{title}</h1>
      <p className="legal-updated">Atualizado em <time dateTime="2026-12-03">3 de dezembro de 2026</time></p>
      {page === '/privacidade' ? <Privacy/> : page === '/cookies' ? <Cookies/> : <Terms/>}
    </main>
    <footer className="legal-footer"><LegalLinks active={page}/></footer>
  </div>
}
