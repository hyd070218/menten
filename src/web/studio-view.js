const byId = id => document.getElementById(id);
const fontSizes = [16, 18, 20, 24, 28];

export function configureStudioView(getPreferences, save) {
  const menu = byId("appearanceMenu");
  const fontSize = byId("editorFontSize");
  function setSize(value) {
    const size = fontSizes.includes(Number(value)) ? Number(value) : 18;
    fontSize.value = String(size);
    document.documentElement.style.setProperty("--script-size", size + "px");
  }
  setSize(getPreferences().editorFontSize);
  fontSize.addEventListener("change", () => {
    setSize(fontSize.value);
    getPreferences().editorFontSize = Number(fontSize.value);
    save();
  });
  document.addEventListener("pointerdown", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });

  const button = byId("focusMode");
  function setFocusMode(enabled) {
    const shell = document.querySelector(".shell");
    const card = document.querySelector(".segment-card.focused");
    const anchor = card?.getBoundingClientRect().top;
    document.body.classList.toggle("writing", enabled);
    button.setAttribute("aria-pressed", String(enabled));
    button.querySelector("span").textContent = enabled ? "退出专注" : "专注写稿";
    if (card && anchor !== undefined) {
      const top = Math.max(shell.getBoundingClientRect().top + 12, Math.min(anchor, shell.getBoundingClientRect().bottom - 100));
      shell.scrollTop += card.getBoundingClientRect().top - top;
    }
  }
  button.addEventListener("click", () => setFocusMode(!document.body.classList.contains("writing")));
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || document.querySelector("dialog[open]")) return;
    if (menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    } else if (document.body.classList.contains("writing")) {
      setFocusMode(false);
      button.focus();
    }
  });
  for (const [id, panel] of [["projectEngineLink", "voice"], ["projectOutputLink", "output"]]) {
    byId(id).onclick = () => document.querySelector('[data-ribbon="' + panel + '"]').click();
  }
}

export function updateOutputSummary(project, provider) {
  const s = project.settings;
  const engine = s.speechMode === "offline" ? "离线校听" : provider === "azure" ? "Azure 自然语音" : "在线自然语音";
  const format = s.outputFormat === "wav" ? "WAV" : "MP3 · " + (s.mp3Bitrate || 192) + " kbps";
  if (byId("projectEngineLabel").textContent !== engine) byId("projectEngineLabel").textContent = engine;
  if (byId("projectOutputLabel").textContent !== format) byId("projectOutputLabel").textContent = format;
}
