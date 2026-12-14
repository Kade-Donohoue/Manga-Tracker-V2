#!/usr/bin/env node
/**
 * Live site check for the extension's adapters.
 *
 *   node tests/sites/run.cjs [--server] [case names...]
 *
 * For each case in cases.json it opens the chapter in a real browser (patchright, from
 * ../kumo), injects the bundled adapters and checks:
 *   - the expected adapter is picked for the URL
 *   - getSourceId / getChapterId / getTitle return values
 *   - the tracker finds its end-of-chapter element, and that it sits near the end of the chapter
 *   - reading through: scrolling to the end with the mouse wheel completes the chapter
 *     (skip with --no-read; not run for page-counter trackers)
 * Case options: "localStorage" (values set before the page loads, e.g. a site's reader settings
 * to test each reading mode), "tracker": "progress" (the tracker follows reading progress rather
 * than an end element, so the element's position isn't checked), "readKey" (read through by
 * pressing this key, for paged readers, instead of scrolling).
 * The read-through also checks the chapter completes while the URL is still on that chapter
 * (readers that load the next chapter in place move the URL on as you scroll into it).
 * With --server it also runs Kumo's getManga on the same URL (needs
 * `pnpm build` in kumo and Redis running) and checks the sourceId matches and the
 * chapter resolves to the server's current index in slugList.
 */
const fs = require('fs');
const path = require('path');

const EXT = path.resolve(__dirname, '../..');
const SERVER = process.env.TOMARI_SERVER_DIR || path.resolve(EXT, '../kumo');

const args = process.argv.slice(2);
const withServer = args.includes('--server');
const only = args.filter((a) => !a.startsWith('--'));
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'));
const selected = cases.filter((c) => !only.length || only.includes(c.name));

// esbuild isn't a direct dependency; use the copy that vite (a devDependency) ships with
function loadEsbuild() {
  const viteDir = path.dirname(require.resolve('vite/package.json', { paths: [EXT] }));
  return require(require.resolve('esbuild', { paths: [viteDir] }));
}

function buildBundle() {
  const result = loadEsbuild().buildSync({
    entryPoints: [path.join(__dirname, 'entry.ts')],
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'warning',
  });
  return result.outputFiles[0].text;
}

// Runs in the page. Returns what the extension would see.
async function inspectInPage({ bundle }) {
  (0, eval)(bundle);
  const adapter = window.__tomariTest.getAdapter();
  const out = { url: location.href, picked: adapter ? adapter.getSiteName() : null };
  if (!adapter) return out;

  // Let lazy readers lay out, then come back to the top like a reader would
  for (let i = 0; i < 25; i++) {
    window.scrollBy(0, 3000);
    await new Promise((r) => setTimeout(r, 200));
  }
  window.scrollTo(0, 0);

  out.sourceId = await adapter.getSourceId();
  out.chapterId = adapter.getChapterId();
  out.title = adapter.getTitle ? adapter.getTitle() : null;

  out.startPath = location.pathname;
  const handle = await adapter.createTracker((data) => {
    // Where the reader was when the chapter completed: the content script saves that chapter
    window.__tomariDone = { ...data, path: location.pathname };
  });
  window.__tomariHandle = handle;
  const target = handle.target;
  out.trackerTarget = !!target;
  if (target) {
    // Position within the scrolling area that holds it (page or an inner reader container)
    let box = target.parentElement;
    while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const scroller = box && box !== document.body ? box : document.scrollingElement;
    const top = target.getBoundingClientRect().top - (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top) + scroller.scrollTop;
    out.targetPct = Math.round((100 * top) / scroller.scrollHeight);
    out.targetText = (target.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  }
  return out;
}

const noRead = args.includes('--no-read');

// Scrolls the reader's own scroll container (the page, or an inner one like Comix's .rpage-main)
// step by step. Synthetic mouse-wheel input would hit the sites' click-catching ad overlays
// instead; programmatic scrolling still fires the scroll events that load lazy content.
async function readThrough(page, readKey) {
  await page.evaluate(() => {
    const scrollers = [document.scrollingElement, ...document.querySelectorAll('*')].filter(
      (el) =>
        el &&
        el.scrollHeight > el.clientHeight + 200 &&
        (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY))
    );
    // The reader is the scroller that holds the tracker's target, else the tallest one
    const target = window.__tomariHandle.target;
    window.__tomariScroller =
      scrollers.filter((el) => el !== document.scrollingElement && el.contains(target)).pop() ||
      scrollers.sort((a, b) => b.scrollHeight - a.scrollHeight)[0] ||
      document.scrollingElement;
    window.__tomariScroller.scrollTop = 0;
    window.__tomariDone = null;
    window.__tomariHandle.start();
  });

  const started = Date.now();
  let stillFor = 0;
  let lastPos = null;
  // Scroll until the reader stops moving (end reached); the tracker then needs its minimum time
  while (readKey && Date.now() - started < 120000) {
    const done = await page.evaluate(() => window.__tomariDone);
    if (done) return { completed: true, seconds: Math.round((Date.now() - started) / 1000), path: done.path };
    await page.keyboard.press(readKey);
    // A page every 1.5 s: faster, and a double-page reader passes the chapter before the
    // trackers' minimum reading time
    await new Promise((res) => setTimeout(res, 1500));
  }
  while (!readKey && Date.now() - started < 120000) {
    const st = await page.evaluate(() => {
      const el = window.__tomariScroller;
      el.scrollBy({ top: Math.round(el.clientHeight * 0.9), behavior: 'instant' });
      return { done: window.__tomariDone, pos: Math.round(el.scrollTop) };
    });
    if (st.done) return { completed: true, seconds: Math.round((Date.now() - started) / 1000), path: st.done.path };
    await new Promise((res) => setTimeout(res, 150));
    stillFor = st.pos === lastPos ? stillFor + 1 : 0;
    lastPos = st.pos;
    if (stillFor > 40 && Date.now() - started > 15000) break;
  }
  const done = await page.evaluate(() => window.__tomariDone);
  if (done) return { completed: true, seconds: Math.round((Date.now() - started) / 1000), path: done.path };
  return { completed: false, note: `scrolled for ${Math.round((Date.now() - started) / 1000)}s, reached ${lastPos}px` };
}

async function main() {
  const { chromium } = require(require.resolve('patchright', { paths: [SERVER, EXT] }));
  const bundle = buildBundle();

  let ctx;
  let serverMods = null;
  if (withServer) {
    const dist = path.join(SERVER, 'dist');
    serverMods = { dist };
    ctx = await require(path.join(dist, 'browser.js')).getBrowser(); // also wires up site modules
  } else {
    const browser = await chromium.launch({ headless: false, channel: 'chrome' });
    ctx = await browser.newContext();
  }

  const results = [];
  for (const c of selected) {
    const r = { name: c.name, problems: [] };
    const page = await ctx.newPage();
    try {
      if (c.localStorage) {
        await page.addInitScript((values) => {
          for (const [k, v] of Object.entries(values)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
        }, c.localStorage);
      }
      await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await new Promise((res) => setTimeout(res, 6000));
      Object.assign(r, await page.evaluate(inspectInPage, { bundle }));

      if (r.picked !== c.site) r.problems.push(`picked adapter "${r.picked}", expected "${c.site}"`);
      if (!r.sourceId || /unknown/i.test(r.sourceId)) r.problems.push(`bad sourceId "${r.sourceId}"`);
      if (r.picked && !r.trackerTarget) r.problems.push('tracker found no end-of-chapter element');
      if (r.trackerTarget && !['page-counter', 'progress'].includes(c.tracker) && r.targetPct < 80) r.problems.push(`tracker element is only ${r.targetPct}% down the chapter`);
      if (r.picked && !r.title) r.problems.push('getTitle returned nothing (falls back to tab title)');

      // Read-through: start the tracker, scroll to the end with the mouse wheel like a reader
      // (so lazy content such as comment threads loads), and expect the chapter to complete.
      if (r.trackerTarget && c.tracker !== 'page-counter' && !noRead) {
        r.read = await readThrough(page, c.readKey);
        if (!r.read.completed) r.problems.push(`tracker never completed after ${c.readKey ? 'paging' : 'scrolling'} to the end (${r.read.note})`);
        else if (r.read.path !== r.startPath) r.problems.push(`completed only after the reader moved on to ${r.read.path} (that chapter would be saved instead)`);
      }

      if (serverMods && c.server) {
        const mod = require(path.join(serverMods.dist, 'sites', c.server.module));
        const job = { data: {}, log: async () => {}, updateProgress: async () => {} };
        const callArgs = c.server.specialFetchDataArg ? [c.url, false, true, [], '', '', job] : [c.url, false, true, [], '', job];
        try {
          const srv = await mod.getManga(...callArgs);
          const slugs = String(srv.slugList).split(',').map((s) => s.trim());
          r.server = { sourceId: srv.sourceId, currentIndex: srv.currentIndex, chapters: slugs.length };
          if (srv.sourceId !== r.sourceId) r.problems.push(`sourceId "${r.sourceId}" != server "${srv.sourceId}"`);
          // Same lookup the content script does
          const texts = String(srv.chapterTextList).split(',').map((s) => s.trim());
          const idx = await page.evaluate(
            async ({ bundle, slugs, texts, chapterId }) => {
              if (!window.__tomariTest) (0, eval)(bundle);
              const a = window.__tomariTest.getAdapter();
              const byId = a.findChapterIndex ? a.findChapterIndex(slugs, chapterId) : slugs.indexOf(chapterId);
              if (byId !== -1) return byId;
              // Then by chapter number, as src/content/index.ts does (MangaFire's chapter links
              // carry a code that isn't in the stored id list)
              const number = a.getChapterNumber?.();
              if (number == null || !Number.isFinite(number) || texts.length !== slugs.length) return -1;
              return texts.findIndex((t) => t !== '' && Number(t) === number);
            },
            { bundle, slugs, texts, chapterId: r.chapterId }
          );
          r.server.extensionIndex = idx;
          if (idx === -1) r.problems.push(`chapter "${r.chapterId}" not found in server slugList`);
          else if (srv.currentIndex !== -1 && idx !== srv.currentIndex) r.problems.push(`extension index ${idx} != server currentIndex ${srv.currentIndex}`);
        } catch (e) {
          r.serverError = String(e.message || e).split('\n')[0];
          r.problems.push(`server getManga failed: ${r.serverError}`);
        }
      }
    } catch (e) {
      r.problems.push(`page error: ${String(e.message || e).split('\n')[0]}`);
    }
    await page.close().catch(() => {});

    results.push(r);
    const status = r.problems.length ? 'FAIL' : 'ok  ';
    console.log(`${status} ${r.name.padEnd(18)} site=${r.picked} sourceId=${r.sourceId} chapter=${r.chapterId} title=${JSON.stringify(r.title)} end=${r.targetPct ?? '-'}%${r.read?.completed ? ` read=${r.read.seconds}s` : ''}${r.server ? ` server=${JSON.stringify(r.server)}` : ''}${r.serverError ? ` serverError="${r.serverError}"` : ''}`);
    for (const p of r.problems) console.log(`       - ${p}`);
  }

  const failed = results.filter((r) => r.problems.length).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
