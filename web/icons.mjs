const paths={
  eye:'M2 12Q12 -4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  route:'M2 6h8l4 12h8M2 18h6l3-6m3-6h8M5 4v4m14 8v4',
  clock:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 6v6l4 2',
  taps:'M3 5h5m4 0h9M3 12h10m4 0h4M3 19h3m4 0h11M8 3h4v4H8zM13 10h4v4h-4zM6 17h4v4H6z',
  bits:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17l2 2 5-5',
  stats:'M2 19h20M3 16C9 16 8 4 12 4S15 16 21 16M12 12v1m0 3v1',
  shield:'M12 2l8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5zM8 12l3 3 5-6',
  right:'M9 6l6 6-6 6',left:'M15 6l-6 6 6 6',down:'M6 9l6 6 6-6',
  close:'M6 6l12 12M18 6L6 18',check:'M4 12l5 5L20 6',
  save:'M12 3v12m-5-5l5 5 5-5M4 15v5h16v-5',
  upload:'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5',
  reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  files:'M3 5h7l2 3h9v11H3zM4 12h16',
  compare:'M3 4h7v16H3zM14 4h7v16h-7z',
  menu:'M3 6h18M3 12h18M3 18h18',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  cpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  search:'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6',
  help:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M9 9a3 3 0 1 1 5 2.2L12 13v1m0 3h.01',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink:'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
  code:'M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16',
  file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6',
  globe:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M3 12h18M12 3Q4 12 12 21Q20 12 12 3',
  target:'M2 12h5m10 0h5M12 2v5m0 10v5M20 12a8 8 0 1 1-16 0a8 8 0 1 1 16 0M13 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0'
}
export function icon(name,size=18) {
  return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
}

export function logo() {
  return '<svg class="logo" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#0b303c"/><path d="M5 28C13 28 14 12 20 12S28 28 35 28" stroke="#50f5c5" stroke-width="2.8"/><path d="M5 12C13 12 14 28 20 28S28 12 35 12" stroke="#fff" stroke-width="2.8"/></svg>'
}
