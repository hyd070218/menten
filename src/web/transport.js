import { icon } from "./icons.js";
import { safeFilename } from "../shared/ssml.js";

function clock(seconds) {
  const tenths = Math.floor(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const second = String(Math.floor(tenths / 10) % 60).padStart(2, "0");
  return `${minutes}:${second}.${tenths % 10}`;
}

export function connectTransport(audio) {
  const get = id => document.getElementById(id);
  const play = get("transportPlay");
  const stop = get("stopAudioBtn");
  const seek = get("transportSeek");
  const options = get("transportOptions");
  const volume = get("transportVolume");
  const speed = get("transportRate");
  const save = get("transportDownload");
  const title = get("playerTitle");
  const elapsed = get("transportElapsed");
  const length = get("transportDuration");
  let loading = false;

  function syncTime() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const current = Math.min(duration, audio.currentTime || 0);
    elapsed.textContent = clock(current);
    length.textContent = clock(duration);
    seek.max = String(duration || 1);
    seek.value = String(current);
    seek.disabled = !duration || !!audio.error;
    seek.setAttribute("aria-valuetext", clock(current) + " / " + clock(duration));
    seek.style.setProperty("--played", (duration ? current / duration * 100 : 0) + "%");
  }
  function syncButtons() {
    const hasTrack = Boolean(audio.getAttribute("src"));
    const playing = !audio.paused && !audio.ended;
    const label = playing ? "暂停试听" : audio.ended ? "重新播放" : "播放试听";
    play.disabled = !hasTrack || !!audio.error;
    play.title = label;
    play.setAttribute("aria-label", label);
    play.innerHTML = icon(playing ? "pause" : "play");
    stop.disabled = !loading && !hasTrack;
  }
  play.addEventListener("click", () => {
    if (!audio.paused && !audio.ended) { audio.pause(); return; }
    if (audio.ended) audio.currentTime = 0;
    audio.play().catch(syncButtons);
  });
  seek.addEventListener("input", () => {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.min(audio.duration, seek.valueAsNumber);
    syncTime();
  });
  volume.addEventListener("input", () => {
    audio.volume = volume.valueAsNumber / 100;
    get("transportVolumeValue").textContent = volume.value + "%";
  });
  speed.addEventListener("change", () => {
    audio.defaultPlaybackRate = Number(speed.value);
    audio.playbackRate = audio.defaultPlaybackRate;
  });
  document.addEventListener("pointerdown", event => {
    if (options.open && !options.contains(event.target)) options.open = false;
  });
  options.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !options.open) return;
    options.open = false;
    options.querySelector("summary").focus();
  });
  for (const event of ["timeupdate", "durationchange", "seeking", "loadedmetadata", "emptied", "error"]) audio.addEventListener(event, syncTime);
  for (const event of ["play", "pause", "ended", "emptied", "error"]) audio.addEventListener(event, syncButtons);
  syncButtons();
  return {
    setTrack(name, mime) {
      title.textContent = name;
      title.title = name;
      const extension = /wav/i.test(mime) ? "wav" : "mp3";
      save.download = safeFilename(name.replace(/\.(mp3|wav)$/i, ""), "试听音频") + "." + extension;
      save.href = audio.src;
      save.hidden = false;
      syncTime();
      syncButtons();
    },
    setLoading(value) {
      loading = value;
      syncButtons();
    },
    clear() {
      loading = false;
      title.textContent = "试听播放器";
      title.removeAttribute("title");
      save.hidden = true;
      save.removeAttribute("href");
      syncTime();
      syncButtons();
    }
  };
}
