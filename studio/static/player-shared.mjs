export const transportPaths = {
  play: 'm8 5 11 7-11 7z',
  pause: 'M8 5v14m8-14v14',
  volume: 'M3 10h4l5-4v12l-5-4H3z M16 9q4 3 0 6 M18 6q7 6 0 12',
  muted: 'M3 10h4l5-4v12l-5-4H3z M16 9l6 6m0-6-6 6',
}

export function mountWaveform(container, peaks) {
  const bars = Math.min(320, peaks.length);
  if (!bars) return null;
  const spacing = 4;
  const height = 128;
  const amplitudes = Array.from({length: bars}, (_, index) => {
    const start = Math.floor(index * peaks.length / bars);
    const end = Math.floor((index + 1) * peaks.length / bars);
    let amplitude = 0;
    for (let i = start; i < end; i++) amplitude = Math.max(amplitude, Math.abs(peaks[i]));
    return amplitude;
  });
  const maximum = Math.max(...amplitudes) || 1;
  function draw(color, className) {
    const canvas = document.createElement('canvas');
    canvas.className = className;
    canvas.width = bars * spacing;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return canvas;
    context.fillStyle = color;
    amplitudes.forEach((amplitude, index) => {
      const barHeight = Math.max(2, Math.round(amplitude / maximum * (height - 4)));
      context.fillRect(index * spacing, Math.floor((height - barHeight) / 2), spacing - 1, barHeight);
    });
    return canvas;
  }
  const layer = document.createElement('div');
  layer.className = 'waveform-layers';
  layer.append(draw('#595959', 'waveform-base'), draw('#fff', 'waveform-played'));
  const cursor = document.createElement('span');
  cursor.className = 'waveform-cursor';
  layer.append(cursor);
  container.replaceChildren(layer);
  return {
    setProgress(fraction) {
      const value = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
      layer.style.setProperty('--wave-progress', value * 100 + '%');
    },
    destroy() { layer.remove(); },
  };
}

export function keyboardPosition(key, position, duration) {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp': return position + 5
    case 'ArrowLeft':
    case 'ArrowDown': return position - 5
    case 'PageUp': return position + duration / 10
    case 'PageDown': return position - duration / 10
    case 'Home': return 0
    case 'End': return duration
    default: return undefined
  }
}
