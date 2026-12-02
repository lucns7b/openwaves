export type Mode = 'link' | 'code' | 'email' | 'google'

export interface Invitation {
  mode: Mode
  recipient: string
  expiresAt: string | null
  maxPlays: number | null
  remaining: number | null
  allowSeek: boolean
}

export interface Track {
  id: string
  title: string
  version: string
  duration: number
  description: string
  peaks: number[]
  grantId: string | null
  cover?: string | null
}

export interface Room extends Invitation {
  playsUsed: number
  sessionExpiresAt: string
  tracks: Track[]
  cover?: string | null
}

export interface Grant {
  grantId: string
  manifest: string
  expiresAt: string
  remaining: number | null
}

export interface AccessNotice {
  title: string
  detail: string
}

const notices: Readonly<Partial<Record<string, AccessNotice>>> = {
  link_required: {
    title: 'Abra seu convite',
    detail: 'Volte para usar o link ou código que você recebeu.',
  },
  invalid_invite: {
    title: 'Confira o convite',
    detail: 'Cole o link completo ou digite o código de 16 caracteres.',
  },
  share_unavailable: {
    title: 'Convite indisponível',
    detail: 'Confira o link ou código, ou peça um novo convite.',
  },
  share_expired: {
    title: 'Convite expirado',
    detail: 'O prazo deste acesso terminou. Você pode pedir um novo convite à SUNSE7.',
  },
  share_revoked: {
    title: 'Convite revogado',
    detail: 'A SUNSE7 encerrou este acesso. Fale com quem enviou seu convite.',
  },
  session_required: {
    title: 'Acesso necessário',
    detail: 'Use seu link ou código de convite para confirmar o acesso.',
  },
  session_expired: {
    title: 'Sessão encerrada',
    detail: 'Use seu link ou código para entrar novamente se o convite ainda estiver válido.',
  },
  session_unavailable: {
    title: 'Convite em uso',
    detail: 'Este acesso está aberto em outra sessão. Saia da outra sessão ou aguarde que ela expire.',
  },
  invalid_code: {
    title: 'Código inválido ou vencido',
    detail: 'Confira o código que recebeu. Se ele foi enviado por e-mail, você pode solicitar outro.',
  },
  play_limit: {
    title: 'Limite de reproduções atingido',
    detail: 'As reproduções deste convite foram usadas. Pausar e retomar uma faixa iniciada nesta sessão mantém a mesma reprodução.',
  },
  stream_budget_reached: {
    title: 'Limite de transmissão atingido',
    detail: 'O limite mensal de transmissão foi atingido. Fale com quem enviou o convite.',
  },
  grant_unavailable: {
    title: 'Reprodução indisponível',
    detail: 'Atualize a sala para recuperar a autorização desta faixa.',
  },
  email_unavailable: {
    title: 'Verificação por e-mail indisponível',
    detail: 'Fale com quem enviou seu convite para confirmar o acesso.',
  },
  mail_unconfigured: {
    title: 'Envio de código indisponível',
    detail: 'Fale com quem enviou seu convite para confirmar o acesso.',
  },
  delivery_failed: {
    title: 'Não foi possível enviar o código',
    detail: 'Aguarde um minuto e tente novamente.',
  },
  email_unauthorized: {
    title: 'E-mail não autorizado',
    detail: 'Escolha a conta Google do endereço que recebeu este convite.',
  },
  google_required: {
    title: 'Confirme seu acesso com Google',
    detail: 'Use a conta do endereço que recebeu este convite.',
  },
  google_unconfigured: {
    title: 'Login com Google indisponível',
    detail: 'Fale com quem enviou seu convite para confirmar o acesso.',
  },
  google_cancelled: {
    title: 'Login cancelado',
    detail: 'Você pode iniciar a verificação com Google novamente.',
  },
  google_invalid: {
    title: 'A verificação com Google terminou',
    detail: 'Abra o convite pelo link ou código para tentar novamente.',
  },
  google_unavailable: {
    title: 'Não foi possível verificar sua conta Google',
    detail: 'Tente novamente em instantes.',
  },
  unsupported_audio: {
    title: 'Este navegador não consegue tocar o áudio',
    detail: 'Abra o convite em um navegador que ofereça reprodução HLS.',
  },
  playback_blocked: {
    title: 'O navegador pausou o início do áudio',
    detail: 'Selecione Reproduzir para continuar.',
  },
  track_unavailable: {
    title: 'Faixa indisponível',
    detail: 'Atualize a sala ou selecione outra faixa.',
  },
  media_unavailable: {
    title: 'Áudio temporariamente indisponível',
    detail: 'Tente retomar a faixa em instantes.',
  },
  seek_disabled: {
    title: 'Busca indisponível',
    detail: 'Este convite permite ouvir a faixa em sequência.',
  },
  connection_failed: {
    title: 'Falha de conexão',
    detail: 'Confira sua conexão e tente novamente.',
  },
  rate_limited: {
    title: 'Muitas tentativas',
    detail: 'Aguarde antes de tentar novamente.',
  },
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly reason: string) { super(reason) }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, payload.error || 'request_failed')
  return payload as T
}

export function accessNotice(reason: string): AccessNotice {
  return (Object.hasOwn(notices, reason) && notices[reason]) || {
    title: 'Não foi possível concluir',
    detail: 'Aguarde um momento e tente novamente.',
  }
}

export function errorNotice(error: unknown): AccessNotice {
  if (!(error instanceof ApiError)) return accessNotice('connection_failed')
  return accessNotice(error.reason)
}

export function clock(seconds: number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}
