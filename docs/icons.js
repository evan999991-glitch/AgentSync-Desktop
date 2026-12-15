const lines={
monitor:'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M12 17v4 M8 21h8',
right:'M9 6l6 6-6 6',
file:'M6 2h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z M13 2v6h6M9 12h6m-6 4h4',
star:'m12 2 3.12 6.32L22 9.34l-5 4.86 1.2 6.89L12 17.83l-6.2 3.26L7 14.2 2 9.34l6.88-1.02Z',
external:'M6 18 18 6 M8 6h10v10',
send:'M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M12 15V3m-5 5 5-5 5 5',
arrow:'M4 12h16m-6-6 6 6-6 6',
plus:'M5 12h14M12 5v14',
tune:'M4 7h4m4 0h8M4 17h8m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
box:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
open:'M4 13v7h16v-7 M12 3v12 M7 10l5 5 5-5',
help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 5 2.2Q12 12 12 14 M12 17h.01',
spark:'M10 3q0 8 8 9-8 1-8 9-1-8-8-9 7-1 8-9z M19 2v6m-3-3h6',
folder:'M2 18V6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z M2 10h20',
shield:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 12l3 3 5-6',
message:'M3 16V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-5 3z M8 9h8 M8 13h5',
user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M5 21v-2a7 5 0 0 1 14 0v2',
team:'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M2 20v-1a7 5 0 0 1 14 0v1 M17 4a4 4 0 0 1 0 7 M19 15q4 1 3 5',
chevron:'M6 9l6 6 6-6',eye:'M2 12Q12-4 22 12 12 28 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
hide:'M3 3l18 18 M9 5Q16 3 22 12l-3 4M15 19Q8 22 2 12l3-4',
lock:'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3',
x:'M6 6l12 12M18 6 6 18'
}
export function icon(el,name) {
  el.setAttribute('aria-hidden','true')
  const content=name==='drive'
    ? '<path fill="#148b54" d="M1 16 9 2h6L7 16l-3 5z"/><path fill="#f9b807" d="M9 2h6l8 14-3 5z"/><path fill="#3177ec" d="M1 16h22l-3 5H4z"/>'
    : '<path d="'+lines[name]+'"/>'
  el.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="'+(name==='drive'?'none':'currentColor')+'" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">'+content+'</svg>'
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon))
