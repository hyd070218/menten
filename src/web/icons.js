const paths = {
  edit: '<path d="m14 5 5 5M3 21l5-1L21 7l-4-4L4 16z"/>',
  enter: '<path d="M19 5v6a3 3 0 0 1-3 3H5m5-5-5 5 5 5"/>',
  checklist: '<path d="m3 7 2 2 3-4m3 2h10M3 16l2 2 3-4m3 2h10"/>',
  expand: '<path d="M9 3H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  type: '<path d="m2 18 5-13h2l5 13M4 14h8m4-2c2-3 6-2 6 1v5m0-5c-6-1-7 5-3 5l3-1"/>',
  tracks: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 8h10M7 12h7M7 16h9"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
  library: '<path d="M3 5v15m4-17v17m4-15v15m4-15 5 14"/>',
  import: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  export: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  sliders: '<path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .2c0 2-2.5 2-2.5 4m0 3h.01"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  wave: '<path d="M2 10v4m4-8v12m4-16v20m4-16v12m4-10v8m4-6v4"/>',
  undo: '<path d="M4 10h10a6 6 0 0 1 0 12M4 10l5-5m-5 5 5 5" transform="translate(0 -2)"/>',
  redo: '<path d="M20 8H10a6 6 0 0 0 0 12m10-12-5-5m5 5-5 5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>', play: '<path d="m7 4 13 8-13 8z"/>',
  headphones: '<path d="M3 15v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="12" width="4" height="8" rx="2"/><rect x="17" y="12" width="4" height="8" rx="2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  split: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 12 12M8 16 20 4"/>',
  music: '<path d="M9 17V6l11-2v11M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
  pause: '<path d="M8 5v14M16 5v14"/>', file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 14h8"/>'
};
export function icon(name) {
  return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || '') + '</svg>';
}
export function loadIcons() {
  for (const slot of document.querySelectorAll('[data-icon]')) slot.innerHTML = icon(slot.dataset.icon);
}
