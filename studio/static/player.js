"use strict";

{
  const player = document.querySelector("#listen");
  const media = player.querySelector("audio");
  const toggle = player.querySelector(".expand-player");
  const panel = player.querySelector("#studio-wave-panel");
  const frame = panel.querySelector(".studio-wave-frame");
  const surface = panel.querySelector("#studio-wave");
  const ruler = panel.querySelector(".studio-timeline");
  const pointer = frame.querySelector(".studio-wave-pointer");
  const seek = frame.querySelector("#studio-wave-seek");
  const status = player.querySelector(".studio-player-status");
  const styleNonce = document.querySelector('meta[name="wave-style-nonce"]').content;
  let track, waveform, pending;

  const timestamp = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

  function tell(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function renderTimeline(duration) {
    ruler.replaceChildren(...Array.from({ length: 5 }, (_, tick) => {
      const label = document.createElement("span");
      label.textContent = timestamp(duration * tick / 4);
      return label;
    }));
  }

  function syncPosition() {
    seek.value = media.currentTime;
    if (track) seek.setAttribute("aria-valuetext", timestamp(media.currentTime) + " de " + timestamp(track.duration));
  }

  async function showWave() {
    if (!track || panel.hidden || waveform || pending) return;
    const request = new AbortController();
    pending = request;
    try {
      const response = await fetch("/api/waveform/" + encodeURIComponent(track.id), { signal: request.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Waveform unavailable");
      const data = await response.json();
      if (request.signal.aborted) return;
      if (!data.peaks?.length || !data.duration) throw new Error("Empty peaks");
      waveform = WaveSurfer.create({
        container: surface,
        media,
        peaks: [data.peaks],
        duration: data.duration,
        height: 104,
        barWidth: 2,
        barGap: 1,
        barMinHeight: 2,
        barRadius: 0,
        waveColor: "#4A4A4A",
        progressColor: "#FFFFFF",
        cursorColor: "#FFFFFF",
        cursorWidth: 2,
        interact: false,
        normalize: true,
        cspNonce: styleNonce,
      });
      waveform.on("ready", syncPosition);
      seek.max = data.duration;
      seek.disabled = false;
      syncPosition();
    } catch (error) {
      if (error.name !== "AbortError") tell("Forma de onda indisponível no momento. Use o controle de posição.");
    } finally {
      if (pending === request) pending = null;
    }
  }

  function discardWave() {
    pending?.abort();
    pending = null;
    waveform?.destroy();
    waveform = null;
    seek.disabled = true;
  }

  toggle.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    toggle.textContent = panel.hidden ? "Forma de onda" : "Recolher";
    if (panel.hidden) discardWave();
    else showWave();
  });

  player.addEventListener("studio-track", event => {
    if (event.detail?.id === track?.id) return;
    discardWave();
    track = event.detail;
    tell("");
    if (track) {
      renderTimeline(track.duration);
      showWave();
    } else if (!panel.hidden) {
      toggle.click();
    }
  });

  seek.addEventListener("input", () => {
    if (!Number.isFinite(media.duration)) media.load();
    media.currentTime = Number(seek.value);
  });

  function fractionAt(event) {
    const box = frame.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  }

  function seekAt(event) {
    if (!track || seek.disabled) return;
    media.currentTime = fractionAt(event) * track.duration;
    syncPosition();
  }

  seek.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    seek.focus({ preventScroll: true });
    seek.setPointerCapture(event.pointerId);
    seekAt(event);
  });
  seek.addEventListener("pointermove", event => {
    if (seek.hasPointerCapture(event.pointerId)) seekAt(event);
  });
  seek.addEventListener("pointerup", event => {
    if (seek.hasPointerCapture(event.pointerId)) seekAt(event);
  });

  frame.addEventListener("pointermove", event => {
    if (!track || seek.disabled || event.pointerType === "touch") return;
    const fraction = fractionAt(event);
    pointer.style.setProperty("--point", fraction * 100 + "%");
    pointer.firstElementChild.textContent = timestamp(fraction * track.duration);
  });

  for (const event of ["timeupdate", "seeking", "loadedmetadata"]) media.addEventListener(event, syncPosition);
  media.addEventListener("loadstart", () => { player.dataset.state = "loading"; tell("Carregando prévia…"); });
  media.addEventListener("waiting", () => { player.dataset.state = "loading"; tell("Carregando áudio…"); });
  media.addEventListener("playing", () => { player.dataset.state = "playing"; tell(""); });
  media.addEventListener("canplay", () => { if (!media.paused) player.dataset.state = "playing"; tell(""); });
  media.addEventListener("pause", () => { player.dataset.state = "paused"; tell(""); });
  media.addEventListener("ended", () => { player.dataset.state = "ended"; tell("Faixa concluída."); });
  media.addEventListener("error", () => {
    if (track) {
      player.dataset.state = "error";
      tell("A prévia não está disponível. Tente reproduzir novamente.");
    }
  });

  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--player-space", player.offsetHeight + "px");
  }).observe(player);
}
