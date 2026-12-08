/** Inline icons. Stroke icons, currentColor, no emoji. */
const wrap = body => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const icon = {
  star: wrap('<polygon points="12 3.2 14.7 9 21 9.7 16.4 14 17.8 20.4 12 17.2 6.2 20.4 7.6 14 3 9.7 9.3 9" fill="currentColor" stroke="none"/>'),
  plus: wrap('<path d="M12 5v14M5 12h14"/>'),
  camera: wrap('<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13.5" r="3.2"/>'),
  mic: wrap('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4"/>'),
  pencil: wrap('<path d="M4 20l1.2-4.2L16.5 4.5a1.8 1.8 0 0 1 2.5 2.5L7.7 18.3z"/>'),
  check: wrap('<path d="M5 12.5l4.2 4.2L19 7"/>'),
  close: wrap('<path d="M6 6l12 12M18 6L6 18"/>'),
  info: wrap('<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>'),
  measure: wrap('<path d="M4 8h16v8H4z"/><path d="M8 8v3M12 8v5M16 8v3"/>'),
  projects: wrap('<path d="M4 7h6l2 2h8v9H4z"/>'),
  tools: wrap('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'),
  more: wrap('<circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none"/>'),
};
