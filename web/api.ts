export type Mode = 'link' | 'code' | 'email'
export interface Track { id:string; title:string; version:string; duration:number; description:string; peaks:number[]; grantId:string|null }
export interface Room { recipient:string; mode:Mode; expiresAt:string|null; maxPlays:number|null; playsUsed:number; remaining:number|null; allowSeek:boolean; sessionExpiresAt:string; tracks:Track[] }
export interface Grant { grantId:string; manifest:string; expiresAt:string; remaining:number|null }

export class ApiError extends Error {
  constructor(readonly status:number, readonly reason:string){ super(reason) }
}
export async function api<T>(path:string, body?:unknown):Promise<T> {
  const res = await fetch(path, { method:body === undefined ? 'GET' : 'POST', credentials:'same-origin', cache:'no-store',
    ...(body === undefined ? {} : {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}) })
  const payload = await res.json().catch(()=>({}))
  if (!res.ok) throw new ApiError(res.status, payload.error || 'request_failed')
  return payload as T
}
export function errorText(error:unknown) {
  if (!(error instanceof ApiError)) return 'A conexão foi interrompida. Tente novamente.'
  if (error.status === 429) return 'Limite de tentativas atingido. Aguarde antes de tentar novamente.'
  if (error.status === 409) return 'O limite de reproduções ou de sessões desta sala foi atingido.'
  if (error.status === 410 || error.status === 404) return 'Este convite expirou, foi revogado ou está indisponível.'
  if (error.status === 401 || error.status === 403) return 'Acesso não autorizado. Confira seu convite e, se solicitado, o código.'
  return 'Não foi possível concluir. Tente novamente em instantes.'
}
export function clock(seconds:number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(total/60) + ':' + String(total%60).padStart(2,'0')
}
