import { useEffect, useState } from 'react';
import { authClient } from './auth/auth-client';
import {
  PROGRESS_UPDATE_MODES,
  getProgressUpdateMode,
  setProgressUpdateMode,
  type ProgressUpdateMode,
} from './shared/progressMode';
import {
  TRACKING_ISSUE_REASONS,
  clearLocalIssues,
  getLocalIssues,
  type TrackingIssue,
} from './shared/trackingIssues';
import { listOps } from './shared/pendingOps';

function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs[0] ?? null));
  });
}

function sendToTab(tabId: number, message: unknown): Promise<any> {
  return new Promise((resolve) => chrome.tabs.sendMessage(tabId, message, resolve));
}

function storageBoolean(key: string): Promise<boolean> {
  return new Promise((resolve) =>
    chrome.storage.local.get(key, (data) => resolve(Boolean(data[key])))
  );
}

function setStorageBoolean(key: string, value: boolean): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.set({ [key]: value }, resolve));
}

export default function Popup() {
  const session = authClient.useSession();
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [pageInfo, setPageInfo] = useState<any>(null);
  const [paused, setPaused] = useState(false);
  const [logging, setLogging] = useState(false);
  const [indicatorDisabled, setIndicatorDisabled] = useState(false);
  const [progressMode, setProgressMode] = useState<ProgressUpdateMode>('any');
  const [busy, setBusy] = useState(true);
  const [issues, setIssues] = useState<TrackingIssue[]>([]);

  useEffect(() => {
    Promise.all([
      queryActiveTab(),
      storageBoolean('trackingPaused'),
      storageBoolean('loggingEnabled'),
      storageBoolean('trackingIndicatorDisabled'),
      getProgressUpdateMode(),
      getLocalIssues(),
    ])
      .then(async ([activeTab, isPaused, isLogging, isIndicatorDisabled, mode, localIssues]) => {
        setIssues(localIssues);
        setTab(activeTab);
        setPaused(isPaused);
        setLogging(isLogging);
        setIndicatorDisabled(isIndicatorDisabled);
        setProgressMode(mode);
        if (activeTab?.id) setPageInfo(await sendToTab(activeTab.id, { type: 'GET_PAGE_INFO' }));
      })
      .finally(() => setBusy(false));
  }, []);

  if (session.isPending || busy) return <PopupShell>Loading...</PopupShell>;
  const toggleIndicator = async () => {
    const next = !indicatorDisabled;
    setIndicatorDisabled(next);
    await setStorageBoolean('trackingIndicatorDisabled', next);
  };
  const indicatorOption = (
    <button onClick={toggleIndicator}>
      {indicatorDisabled ? 'Enable tracking indicator' : 'Disable tracking indicator'}
    </button>
  );

  if (session.error)
    return (
      <PopupShell>
        <p>Unable to load your session.</p>
        {indicatorOption}
      </PopupShell>
    );
  if (!session.data) {
    return (
      <PopupShell>
        <p>Sign in to sync your manga tracking.</p>
        <button
          onClick={() =>
            chrome.tabs.create({
              url: `${process.env.PLASMO_PUBLIC_BACKEND_URL ?? 'https://manga.kdonohoue.com'}/sign-in`,
            })
          }
        >
          Open sign in
        </button>
        {indicatorOption}
      </PopupShell>
    );
  }

  const updatePaused = async () => {
    const next = !paused;
    setPaused(next);
    await setStorageBoolean('trackingPaused', next);
    if (tab?.id)
      await sendToTab(tab.id, { type: 'TRACKING_PAUSED_CHANGED', payload: { paused: next } });
  };

  const startTracking = async () => {
    if (!tab?.id) return;
    await sendToTab(tab.id, { type: 'OPEN_TRACK_PROMPT' });
  };

  return (
    <PopupShell>
      <div className="row">
        <strong>Tomari</strong>
        <span className={paused ? 'status off' : 'status on'}>{paused ? 'Paused' : 'Running'}</span>
      </div>
      <p className="muted">
        {pageInfo?.title
          ? `Currently watching ${pageInfo.title}`
          : 'Page not supported for tracking'}
      </p>
      {pageInfo?.checkError && (
        <p className="warn">Couldn't check whether this manga is tracked. Is the site reachable?</p>
      )}
      <div className="actions">
        <button onClick={updatePaused}>{paused ? 'Resume tracking' : 'Pause tracking'}</button>
        <button
          onClick={async () => {
            const next = !logging;
            setLogging(next);
            await setStorageBoolean('loggingEnabled', next);
          }}
        >
          {logging ? 'Disable logging' : 'Enable logging'}
        </button>
        {pageInfo?.sourceId && !pageInfo.isTracking && !pageInfo.checkError && (
          <button onClick={startTracking}>Start tracking</button>
        )}
        {indicatorOption}
      </div>
      <fieldset className="setting">
        <legend>Update my saved chapter when I finish</legend>
        {PROGRESS_UPDATE_MODES.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name="progressMode"
              value={option.value}
              checked={progressMode === option.value}
              onChange={async () => {
                setProgressMode(option.value);
                await setProgressUpdateMode(option.value);
              }}
            />
            <span>
              {option.label}
              <small className="muted">{option.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <RecentProblems
        issues={issues}
        onClear={async () => {
          await clearLocalIssues();
          setIssues([]);
        }}
      />
      <CopyDebugInfo tab={tab} pageInfo={pageInfo} issues={issues} />
    </PopupShell>
  );
}

/** How long ago, short: "just now", "5 min ago", "3 h ago", "2 d ago" */
function ago(at: number) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** Chapters that didn't save, and why (kept by the background, newest first). */
function RecentProblems({ issues, onClear }: { issues: TrackingIssue[]; onClear: () => void }) {
  if (issues.length === 0) return null;
  const shown = issues.slice(0, 10);
  return (
    <details className="setting problems">
      <summary>
        Recent problems <span className="badge">{issues.length}</span>
      </summary>
      <ul>
        {shown.map((issue, i) => (
          <li key={`${issue.at}-${i}`}>
            <div>{TRACKING_ISSUE_REASONS[issue.reason] ?? issue.reason}</div>
            <small className="muted">
              {issue.title || issue.sourceId || 'Unknown manga'}
              {issue.chapterNumber != null ? ` · Ch. ${issue.chapterNumber}` : ''} · {issue.site} ·{' '}
              {ago(issue.at)}
              {issue.url && (
                <>
                  {' · '}
                  <a href={issue.url} target="_blank" rel="noreferrer">
                    open
                  </a>
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
      {issues.length > shown.length && (
        <small className="muted">{issues.length - shown.length} older not shown</small>
      )}
      <button onClick={onClear}>Clear</button>
    </details>
  );
}

/** Everything useful for a bug report, as text on the clipboard. Nothing is sent anywhere. */
async function debugInfoText(tab: chrome.tabs.Tab | null, pageInfo: any, issues: TrackingIssue[]) {
  const manifest = chrome.runtime.getManifest();
  const [ops, settings] = await Promise.all([
    listOps(),
    new Promise<Record<string, unknown>>((resolve) =>
      chrome.storage.local.get(
        ['trackingPaused', 'progressUpdateMode', 'trackingIndicatorDisabled', 'loggingEnabled'],
        resolve
      )
    ),
  ]);
  const info = {
    extension: `${manifest.name} ${manifest.version}`,
    browser: navigator.userAgent,
    at: new Date().toISOString(),
    tab: tab?.url ?? null,
    page: pageInfo ?? null,
    settings,
    pendingOps: ops.map(
      ({
        id,
        kind,
        phase,
        status,
        siteName,
        sourceId,
        chapterId,
        chapterNumber,
        startedAt,
        retryAt,
        attempts,
        waitReason,
        error,
      }) => ({
        id,
        kind,
        phase,
        status,
        siteName,
        sourceId,
        chapterId,
        chapterNumber,
        startedAt: new Date(startedAt).toISOString(),
        retryAt: retryAt ? new Date(retryAt).toISOString() : undefined,
        attempts,
        waitReason,
        error,
      })
    ),
    recentProblems: issues.slice(0, 10).map(({ title: _title, ...issue }) => ({
      ...issue,
      at: new Date(issue.at).toISOString(),
    })),
  };
  return '```json\n' + JSON.stringify(info, null, 2) + '\n```';
}

function CopyDebugInfo(props: {
  tab: chrome.tabs.Tab | null;
  pageInfo: any;
  issues: TrackingIssue[];
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <div className="debug">
      <button
        className="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(
              await debugInfoText(props.tab, props.pageInfo, props.issues)
            );
            setState('copied');
          } catch {
            setState('failed');
          }
          window.setTimeout(() => setState('idle'), 2500);
        }}
      >
        {state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy" : 'Copy debug info'}
      </button>
      <small className="muted">
        For bug reports: this page, the extension's state, recent problems.
      </small>
    </div>
  );
}

function PopupShell({ children }: { children: React.ReactNode }) {
  return (
    <main>
      <style>{`body{margin:0;background:#0f172a;color:#f8fafc;font:14px system-ui,sans-serif}main{width:320px;padding:16px}.row{display:flex;justify-content:space-between;align-items:center}.muted{color:#cbd5e1}.status{padding:4px 8px;border-radius:8px}.on{background:#14532d}.off{background:#7f1d1d}.actions{display:flex;gap:8px;flex-wrap:wrap}.setting{margin:14px 0 0;padding:10px 12px;border:1px solid rgba(148,163,184,.25);border-radius:8px}.setting legend{padding:0 4px;color:#cbd5e1;font-size:12px}.setting label{display:flex;gap:8px;align-items:flex-start;margin-top:8px;cursor:pointer}.setting input{margin-top:3px}.setting small{display:block;margin-top:2px;font-size:12px}button{border:0;border-radius:8px;padding:8px 10px;background:#2563eb;color:#fff;cursor:pointer}.problems summary{cursor:pointer;color:#fbbf24}.problems .badge{background:#78350f;color:#fde68a;border-radius:8px;padding:0 6px;font-size:12px}.problems ul{list-style:none;margin:8px 0;padding:0;max-height:220px;overflow:auto}.problems li{padding:6px 0;border-bottom:1px solid rgba(148,163,184,.15)}.problems small{display:block;font-size:12px}.problems a{color:#93c5fd}.warn{color:#fbbf24;font-size:13px}.debug{margin-top:14px;display:flex;gap:8px;align-items:center}.debug small{font-size:11px}button.secondary{background:rgba(255,255,255,.08);color:#e2e8f0}`}</style>
      {children}
    </main>
  );
}
