import { keyboardPosition, mountWaveform } from "./player-shared.mjs";

"use strict";

{
  const player = document.querySelector("#listen");
  let media = player.querySelector("[data-preview-active]");
  let mediaEvents;
  const peaksCache = new Map();
  const panel = player.querySelector("#studio-wave-panel");
  const frame = panel.querySelector(".studio-wave-frame");
  const surface = panel.querySelector("#studio-wave");
  const ruler = panel.querySelector(".studio-timeline");
  const pointer = frame.querySelector(".studio-wave-pointer");
  const seek = frame.querySelector("#studio-wave-seek");
  const status = player.querySelector(".studio-player-status");
  let track, waveform, scrubPointer, waitingTimer;

  const timestamp = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

  function tell(message) {
    clearTimeout(waitingTimer);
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
    seek.disabled = !track || !Number.isFinite(media.duration);
    seek.max = track?.duration || 1;
    seek.value = media.currentTime;
    if (track) waveform?.setProgress(media.ended ? 1 : media.currentTime / track.duration);
    if (track) seek.setAttribute("aria-valuetext", timestamp(media.currentTime) + " de " + timestamp(track.duration));
  }

  function fetchPeaks(id) {
    if (peaksCache.has(id)) return peaksCache.get(id);
    const request = new AbortController();
    const promise = fetch("/api/waveform/" + encodeURIComponent(id), { signal: request.signal, cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error("Waveform unavailable");
        return response.json();
      }).catch(error => {
        if (peaksCache.get(id)?.request === request) peaksCache.delete(id);
        throw error;
      });
    peaksCache.set(id, { request, promise });
    if (peaksCache.size > 3) {
      const stale = [...peaksCache.keys()].find(key => key !== track?.id && key !== id);
      if (stale) {
        peaksCache.get(stale).request.abort();
        peaksCache.delete(stale);
      }
    }
    return peaksCache.get(id);
  }

  async function showWave() {
    const current = track;
    const load = fetchPeaks(current.id);
    try {
      const data = await load.promise;
      if (track !== current) return;
      if (!data.peaks?.length || !data.duration) throw new Error("Empty peaks");
      waveform = mountWaveform(surface, data.peaks);
      syncPosition();
    } catch (error) {
      if (track === current && error.name !== "AbortError") tell("Forma de onda indisponível no momento. Você ainda pode buscar na faixa.");
    }
  }

  function discardWave() {
    endScrub();
    waveform?.destroy();
    waveform = null;
    seek.disabled = true;
  }

  player.addEventListener("studio-track", event => {
    if (event.detail?.id === track?.id) return;
    discardWave();
    track = event.detail;
    if (track?.media !== media && track) {
      media = track.media;
      bindMedia();
    }
    tell("");
    if (track) {
      renderTimeline(track.duration);
      syncPosition();
      showWave();
    } else {
      for (const load of peaksCache.values()) load.request.abort();
      peaksCache.clear();
    }
  });

  player.addEventListener("studio-warm-track", event => {
    void fetchPeaks(event.detail).promise.catch(() => {});
  });

  seek.addEventListener("input", () => {
    if (!Number.isFinite(media.duration)) media.load();
    media.currentTime = Number(seek.value);
  });

  seek.addEventListener("keydown", event => {
    if (seek.disabled || !track) return;
    const target = keyboardPosition(event.key, media.currentTime, track.duration);
    if (target === undefined) return;
    event.preventDefault();
    media.currentTime = Math.max(0, Math.min(track.duration, target));
    syncPosition();
  });

  function fractionAt(event) {
    const box = frame.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  }

  function showPosition(fraction) {
    pointer.style.setProperty("--point", fraction * 100 + "%");
    pointer.dataset.edge = fraction < .08 ? "start" : fraction > .92 ? "end" : "";
    pointer.firstElementChild.textContent = timestamp(fraction * track.duration);
  }

  function endScrub() {
    const captured = scrubPointer;
    scrubPointer = undefined;
    delete frame.dataset.scrubbing;
    if (captured !== undefined && seek.hasPointerCapture(captured)) seek.releasePointerCapture(captured);
  }

  seek.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !track || seek.disabled) return;
    event.preventDefault();
    seek.focus({ preventScroll: true });
    seek.setPointerCapture(event.pointerId);
    scrubPointer = event.pointerId;
    frame.dataset.scrubbing = "";
    showPosition(fractionAt(event));
  });
  seek.addEventListener("pointermove", event => {
    if (scrubPointer === event.pointerId && track) showPosition(fractionAt(event));
  });
  seek.addEventListener("pointerup", event => {
    if (scrubPointer !== event.pointerId || !track) return;
    const fraction = fractionAt(event);
    endScrub();
    media.currentTime = Math.min(Math.max(0, media.duration - .05), fraction * track.duration);
    syncPosition();
  });
  for (const event of ["pointercancel", "lostpointercapture"]) seek.addEventListener(event, event => {
    if (scrubPointer === event.pointerId) endScrub();
  });

  frame.addEventListener("pointermove", event => {
    if (!track || seek.disabled || scrubPointer !== undefined || event.pointerType === "touch") return;
    showPosition(fractionAt(event));
  });

  function bindMedia() {
    mediaEvents?.abort();
    mediaEvents = new AbortController();
    const on = (name, callback) => media.addEventListener(name, callback, { signal: mediaEvents.signal });
    for (const event of ["timeupdate", "seeking", "seeked", "loadedmetadata"]) on(event, syncPosition);
    on("loadstart", () => { player.dataset.state = "loading"; tell("Carregando prévia…"); });
    on("waiting", () => {
      clearTimeout(waitingTimer);
      waitingTimer = setTimeout(() => {
        if (!media.paused && media.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
          player.dataset.state = "loading";
          tell("Carregando áudio…");
        }
      }, 250);
    });
    on("playing", () => { player.dataset.state = "playing"; tell(""); });
    on("canplay", () => { if (!media.paused) player.dataset.state = "playing"; tell(""); });
    on("pause", () => { player.dataset.state = "paused"; tell(""); });
    on("ended", () => { player.dataset.state = "ended"; syncPosition(); tell(""); });
    on("error", () => {
      if (track) {
        player.dataset.state = "error";
        tell("A prévia não está disponível. Tente reproduzir novamente.");
      }
    });
  }

  bindMedia();

  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--player-space", player.offsetHeight + "px");
  }).observe(player);
}
