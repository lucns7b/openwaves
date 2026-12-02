export const transportPaths: Record<'play' | 'pause' | 'volume' | 'muted', string>
export function mountWaveform(container: HTMLElement, peaks: readonly number[]): {
  setProgress(fraction: number): void
  destroy(): void
} | null
export function keyboardPosition(key: string, position: number, duration: number): number | undefined
