// Fills every [data-reader] element with a mock browser showing an abstract manga chapter.
// The manga is fictional; panels are CSS shapes, not real artwork.
const PAGES = `
  <div class="pnl wide speed" style="height:100%"><div class="bubble" style="left:38%;top:36%">Not yet!</div></div>
  <div class="pnl tall tone"><div class="bubble" style="left:12px;top:14px;border-radius:40%">…the lantern<br>went out?</div></div>
  <div class="pnl grad"></div>
  <div class="pnl dark"><div class="bubble" style="right:10px;bottom:12px">Run!</div></div>
  <div class="pnl wide tone" style="opacity:.9"></div>
  <div class="pnl speed"></div>
  <div class="pnl grad"><div class="bubble" style="left:14px;top:20px;border-radius:45%">I'll find<br>the way back.</div></div>
  <div class="end-marker">End of chapter 47 · Next chapter →</div>
`;

for (const el of document.querySelectorAll('[data-reader]')) {
  const url = el.dataset.url || 'mangadex.org/chapter/7f3a…/1';
  const active = el.hasAttribute('data-active') ? ' active' : '';
  el.innerHTML = `
    <div class="chrome-bar">
      <div class="nav">
        <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>
        <svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>
        <svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.05-4.95M19 4v4h-4"/></svg>
      </div>
      <div class="url">🔒 <b>${url.split('/')[0]}</b>/${url.split('/').slice(1).join('/')}</div>
      <div class="ext-btn${active}"><img src="icon.png" alt=""></div>
    </div>
    <div class="reader">
      <div class="reader-top">
        <strong>The Lantern Keeper's Apprentice</strong><span>Chapter 47 — Embers</span>
        <span class="sp"></span><span class="chip">← Ch. 46</span><span class="chip">Ch. 48 →</span>
      </div>
      <div class="pages" style="${el.dataset.scroll ? `transform:translateY(${el.dataset.scroll}px)` : ''}">${PAGES}</div>
    </div>`;
}
