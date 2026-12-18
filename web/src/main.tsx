import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './app/styles.css';

import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { needsReview } from './core/ingest/pipeline';
import { applyTheme, boot, bootError, db, desktop, go, index, menuOpen, openFile, ready, rev, route, storeKind, toasts } from './app/state';
import { Icon, Logo, modal } from './app/ui';
import { Home, ScanOverlay } from './app/screens/Home';
import { Passport, ToolDetail, Tools } from './app/screens/Tools';
import { FileDrawer, Files, PartDetail, Parts, Review } from './app/screens/Library';
import { Knowledge, Search } from './app/screens/Find';
import { Board, Inquiry, MaintenancePage, QuotesPage } from './app/screens/Business';
import { Calculators } from './app/screens/Calc';
import { Guide, Settings, Sources } from './app/screens/Admin';

declare const __APP_VERSION__: string;

const NAV: [string, [string, string, string][]][] = [
  ['Work', [['home', 'Start', 'home'], ['tools', 'Tools', 'tool'], ['parts', 'Parts', 'part'], ['board', 'Lifecycle board', 'board']]],
  ['Find', [['search', 'Search', 'search'], ['files', 'Files', 'file'], ['knowledge', 'Knowledge', 'bulb']]],
  ['Business', [['quotes', 'Quotations', 'quote'], ['inquiry', 'New inquiry', 'sparkle'], ['maintenance', 'Maintenance', 'wrench']]],
  ['Engineering', [['calc', 'Calculators', 'calc']]],
  ['Data', [['sources', 'Folders', 'folder'], ['review', 'Review queue', 'inbox'], ['settings', 'Settings', 'gear'], ['guide', 'How it works', 'book']]],
];
const ALIAS: Record<string, string> = { tool: 'tools', passport: 'tools', part: 'parts' };

function Sidebar() {
  rev.value;
  const page = ALIAS[route.value.page] || route.value.page;
  let review = 0;
  for (const f of db.files.values()) if (needsReview(f)) review++;
  const label = (id: string, l: string) => (id === 'tools' ? db.profile.item.many : id === 'parts' ? db.profile.part.many : l);
  return (
    <aside class={'side' + (menuOpen.value ? ' open' : '')} onClick={(e: MouseEvent) => { if (e.target === e.currentTarget) menuOpen.value = false; }}>
      <a class="brand" href="#/"><Logo /><span>Toolroom PLM<small>{db.profile.label}</small></span></a>
      <nav class="nav" aria-label="Main">
        {NAV.map(([group, links]) => <div key={group}><h4>{group}</h4>{links.map(([id, l, icon]) => <a key={id} href={'#/' + (id === 'home' ? '' : id)} aria-current={page === id ? 'page' : undefined}><Icon name={icon} />{label(id, l)}{id === 'review' && review > 0 && <span class="count">{review}</span>}</a>)}</div>)}
      </nav>
      <div class="side-foot">
        <div>v{__APP_VERSION__} · {storeKind.value === 'desktop' ? 'desktop program' : storeKind.value === 'memory' ? 'not saved' : 'data stays in this browser'}</div>
        {!desktop.value && <div><a href="https://github.com/ajus00/toolroom-plm/releases/latest" target="_blank" rel="noopener">Get the Windows program</a></div>}
      </div>
    </aside>
  );
}

function GlobalSearch() {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.isContentEditable) { e.preventDefault(); input.current?.focus(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const q = text.trim();
  const hits = open && q.length >= 2 ? index.search(q, { limit: 6 }).hits : [];
  const last = q.split(/\s+/).pop() || '';
  const words = open && last.length >= 2 && !last.includes(':') ? index.suggest(last, 4).filter(w => w !== last.toLowerCase()) : [];
  const submit = (s: string) => { setOpen(false); setAt(-1); input.current?.blur(); go('search?q=' + encodeURIComponent(s)); };
  const pick = (i: number) => {
    const h = hits[i];
    if (!h) return;
    setOpen(false); setText('');
    if (h.doc.type === 'item') go('tool/' + h.doc.id); else if (h.doc.type === 'part') go('part/' + h.doc.id); else if (h.doc.type === 'file') openFile.value = h.doc.id; else go('search?q=' + encodeURIComponent(q) + '&in=lesson');
  };
  return (
    <form class="gsearch" role="search" onSubmit={(e: Event) => { e.preventDefault(); if (at >= 0) pick(at); else if (q) submit(q); }}>
      <Icon name="search" />
      <input ref={input} value={text} placeholder="Search tools, parts, files and lessons" aria-label="Search" onInput={(e: any) => { setText(e.target.value); setOpen(true); setAt(-1); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e: KeyboardEvent) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(hits.length - 1, at + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(-1, at - 1)); } else if (e.key === 'Escape') { setOpen(false); input.current?.blur(); } }} />
      <kbd>/</kbd>
      {open && (hits.length > 0 || words.length > 0) && (
        <div class="suggest">
          {words.length > 0 && <div class="row tight" style="padding:4px 8px">{words.map(w => <span key={w} class="chip btnlike mono" onMouseDown={(e: Event) => { e.preventDefault(); const parts = q.split(/\s+/); parts[parts.length - 1] = w; setText(parts.join(' ') + ' '); }}>{w}</span>)}</div>}
          {hits.map((h, i) => <button type="button" key={h.doc.type + h.doc.id} class={i === at ? 'on' : ''} onMouseDown={(e: Event) => { e.preventDefault(); pick(i); }}><Icon name={h.doc.type === 'item' ? 'tool' : h.doc.type === 'part' ? 'part' : h.doc.type === 'lesson' ? 'bulb' : 'file'} /><span class="grow ell"><b>{h.doc.title}</b> <span class="faint">{h.doc.sub}</span></span></button>)}
          <button type="button" onMouseDown={(e: Event) => { e.preventDefault(); submit(q); }}><Icon name="search" /><span>All results for "{q}"</span></button>
        </div>
      )}
    </form>
  );
}

function Page() {
  const r = route.value;
  switch (r.page) {
    case 'home': return <Home />;
    case 'tools': return <Tools />;
    case 'tool': return <ToolDetail />;
    case 'passport': return <Passport />;
    case 'parts': return <Parts />;
    case 'part': return <PartDetail />;
    case 'files': return <Files />;
    case 'review': return <Review />;
    case 'search': return <Search />;
    case 'knowledge': return <Knowledge />;
    case 'board': return <Board />;
    case 'quotes': return <QuotesPage />;
    case 'inquiry': return <Inquiry />;
    case 'maintenance': return <MaintenancePage />;
    case 'calc': return <Calculators />;
    case 'sources': return <Sources />;
    case 'settings': return <Settings />;
    case 'guide': return <Guide />;
    default: return <div class="page"><h1>Page not found</h1><a href="#/">Back to the start</a></div>;
  }
}

function App() {
  if (bootError.value) return <div class="page" style="max-width:640px;margin-top:10vh"><h1>Toolroom PLM could not start</h1><p class="note bad">{bootError.value}</p><p class="muted">Reload the page. If the browser is in a private window, local storage may be blocked: use a normal window or the desktop program.</p></div>;
  if (!ready.value) return <div class="empty" style="min-height:100vh"><Logo size={48} /><span class="spin" /></div>;
  rev.value;
  const theme = db.meta.settings.theme;
  const cycle = async () => { db.meta.settings.theme = theme === 'auto' ? 'dark' : theme === 'dark' ? 'light' : 'auto'; await db.saveMeta(); applyTheme(); };
  const M = modal.value;
  return (
    <div class="app">
      <Sidebar />
      <div class="main">
        <header class="top">
          <button class="btn ghost icon burger" aria-label="Menu" onClick={() => { menuOpen.value = !menuOpen.value; }}><Icon name="menu" /></button>
          <GlobalSearch />
          <span class="grow" />
          <a class="btn ghost icon" href="#/guide" title="How it works" aria-label="How it works"><Icon name="info" /></a>
          <button class="btn ghost icon" onClick={cycle} title={`Appearance: ${theme}`} aria-label="Change appearance"><Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'eye'} /></button>
        </header>
        <main><Page /></main>
      </div>
      {openFile.value && <FileDrawer />}
      {M && <M />}
      <ScanOverlay />
      <div class="toasts" role="status" aria-live="polite">{toasts.value.map(t => <div key={t.id} class={'toast ' + (t.kind || '')}><span class="grow">{t.text}</span>{t.action && <button class="btn sm brass" onClick={t.action.run}>{t.action.label}</button>}</div>)}</div>
    </div>
  );
}

render(<App />, document.getElementById('app')!);
boot();
