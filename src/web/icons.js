// Line icons (24px grid, 1.7 stroke). Filled glyphs mark themselves with data-fill.
const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  insertAbove: '<path d="M12 3v8M8 7h8"/><rect x="4" y="14" width="16" height="6" rx="2"/>',
  insertBelow: '<rect x="4" y="4" width="16" height="6" rx="2"/><path d="M12 13v8M8 17h8"/>',
  plug: '<path d="M9 3v5m6-5v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"/><path d="M20 21v-5h-5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  folder: '<path d="M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .2c0 2-2.5 2-2.5 4m0 3h.01"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  panelRight: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  play: '<path data-fill d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>',
  pause: '<rect data-fill x="6" y="4.5" width="4" height="15" rx="1.2"/><rect data-fill x="14" y="4.5" width="4" height="15" rx="1.2"/>',
  stop: '<rect data-fill x="6" y="6" width="12" height="12" rx="2"/>',
  prev: '<path d="M6 5v14"/><path data-fill d="M19 6.2v11.6a.8.8 0 0 1-1.25.66L9.6 12.66a.8.8 0 0 1 0-1.32l8.15-5.8A.8.8 0 0 1 19 6.2z"/>',
  next: '<path d="M18 5v14"/><path data-fill d="M5 6.2v11.6a.8.8 0 0 0 1.25.66l8.15-5.8a.8.8 0 0 0 0-1.32L6.25 5.54A.8.8 0 0 0 5 6.2z"/>',
  export: '<path d="M12 15V3m-5 5 5-5 5 5"/><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
  import: '<path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 20h16"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6m-6 4h6m-6 4h3"/>',
  cloud: '<path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.4 9.2 4.5 4.5 0 0 0 7 18z"/>',
  offline: '<path d="M4 9a12 12 0 0 1 16 0M7.5 12.5a7 7 0 0 1 9 0M10.8 16a2 2 0 0 1 2.4 0"/><path d="M3 3l18 18"/>',
  enter: '<path d="M19 5v6a3 3 0 0 1-3 3H5m5-5-5 5 5 5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  music: '<path d="M9 17V6l11-2v11"/><ellipse cx="6.5" cy="17.5" rx="2.5" ry="2"/><ellipse cx="17.5" cy="15.5" rx="2.5" ry="2"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M9 9v11"/>',
  more: '<circle data-fill cx="5" cy="12" r="1.6"/><circle data-fill cx="12" cy="12" r="1.6"/><circle data-fill cx="19" cy="12" r="1.6"/>',
  follow: '<path d="M4 6h9M4 12h9M4 18h6"/><path d="M18.5 6v12m-3-3 3 3 3-3"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3v3.5a4 4 0 0 0 1.6 3.2L12 12l-2.4 2.3A4 4 0 0 0 8 17.5V21m8-18v3.5a4 4 0 0 1-1.6 3.2L12 12l2.4 2.3a4 4 0 0 1 1.6 3.2V21"/>',
  pauseGap: '<path d="M4 12h3m10 0h3"/><path d="M10 7v10m4-10v10"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.85-4.25 4.15 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.65l5.9-.85z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  split: '<path d="M12 3v18"/><path d="m8 8-4 4 4 4m8-8 4 4-4 4"/>',
  merge: '<path d="M4 12h16"/><path d="m8 7 4 5-4 5m8-10-4 5 4 5"/>',
  arrowUp: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.1A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-2.7 3.4M6.3 7.4C3.9 9.1 2.5 12 2.5 12S6 18 12 18c1.6 0 3-.4 4.2-1"/>',
  repeat: '<path d="M17 2.5 20.5 6 17 9.5"/><path d="M4 11.5V10a4 4 0 0 1 4-4h12.5M7 21.5 3.5 18 7 14.5"/><path d="M20 12.5V14a4 4 0 0 1-4 4H3.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20.5a8 8 0 0 1 16 0"/>',
  wand: '<path d="m15 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1zM5 19 16 8"/>',
  reveal: '<path d="M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 11v5m-2.5-2.5L12 16l2.5-2.5"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>',
  gauge: '<path d="M4.2 17.5a9 9 0 1 1 15.6 0"/><path d="m12 13.5 4-5"/><circle cx="12" cy="14" r="1.4"/>',
  grip: '<circle data-fill cx="9" cy="6" r="1.5"/><circle data-fill cx="15" cy="6" r="1.5"/><circle data-fill cx="9" cy="12" r="1.5"/><circle data-fill cx="15" cy="12" r="1.5"/><circle data-fill cx="9" cy="18" r="1.5"/><circle data-fill cx="15" cy="18" r="1.5"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3Z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  chat: '<path d="M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M17 9h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v3l-4-3h-3"/>',
  waves: '<path d="M3 9.5c2.25-2.6 4.5 2.6 6.75 0s4.5 2.6 6.75 0 3.4-1.3 4.5 0M3 15.5c2.25-2.6 4.5 2.6 6.75 0s4.5 2.6 6.75 0 3.4-1.3 4.5 0"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>',
  file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7m-7 4h5"/>',
  pointer: '<path d="M6 3.5 18.5 10l-5.4 1.6L10.6 17z"/><path d="m13.2 11.7 4.8 4.8"/>',
  arrowLeft: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  arrowRight: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
  bulb: '<path d="M9 17.5h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2v.2h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  sparkle: '<path d="M12 3.5 13.8 10l6.7 2-6.7 2L12 20.5 10.2 14l-6.7-2 6.7-2z"/>',
};

export function icon(name, size = 18) {
  const body = (paths[name] || "").replace(/<(\w+) data-fill /g, '<$1 fill="currentColor" stroke="none" ');
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function loadIcons(root = document) {
  for (const slot of root.querySelectorAll("[data-icon]")) {
    if (slot.dataset.iconLoaded === slot.dataset.icon) continue;
    const svg = icon(slot.dataset.icon);
    if (slot.tagName === "SPAN" && !slot.childElementCount) slot.outerHTML = svg;
    else { slot.insertAdjacentHTML("afterbegin", svg); slot.dataset.iconLoaded = slot.dataset.icon; }
  }
}

export function setIcon(element, name) {
  const existing = element.querySelector("svg");
  if (existing) existing.outerHTML = icon(name);
  else element.insertAdjacentHTML("afterbegin", icon(name));
  element.dataset.iconLoaded = name;
}
