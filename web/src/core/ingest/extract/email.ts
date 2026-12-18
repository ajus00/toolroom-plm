// E-mail readers. An .eml file is plain RFC 5322 text, so headers and the first text part are read
// directly. An Outlook .msg file is a compound binary; its subject, sender and body are stored as
// UTF-16 strings, which are picked out without unpacking the container.

export interface MailResult { from?: string; to?: string; subject?: string; date?: string; text: string }

function decodeWords(s: string): string {
  // RFC 2047 encoded words: =?utf-8?B?...?= and =?iso-8859-1?Q?...?=
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, charset: string, enc: string, body: string) => {
    try {
      let bytes: Uint8Array;
      if (enc.toLowerCase() === 'b') bytes = Uint8Array.from(atob(body), c => c.charCodeAt(0));
      else bytes = qpBytes(body.replace(/_/g, ' '));
      return new TextDecoder(charset.toLowerCase() === 'utf-8' ? 'utf-8' : 'windows-1252').decode(bytes);
    } catch { return body; }
  });
}

function qpBytes(s: string): Uint8Array {
  const out: number[] = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(t.substr(i + 1, 2))) { out.push(parseInt(t.substr(i + 1, 2), 16)); i += 2; }
    else out.push(t.charCodeAt(i) & 0xff);
  }
  return Uint8Array.from(out);
}

function splitHead(raw: string): { head: Record<string, string>; body: string } {
  const cut = raw.search(/\r?\n\r?\n/);
  const headText = cut < 0 ? raw : raw.slice(0, cut);
  const body = cut < 0 ? '' : raw.slice(cut).replace(/^\r?\n\r?\n/, '');
  const head: Record<string, string> = {};
  for (const line of headText.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) head[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { head, body };
}

function decodeBody(body: string, enc: string | undefined, charset: string | undefined): string {
  const cs = charset && /utf-?8/i.test(charset) ? 'utf-8' : 'windows-1252';
  const e = (enc || '').toLowerCase();
  try {
    if (e === 'base64') return new TextDecoder(cs).decode(Uint8Array.from(atob(body.replace(/\s+/g, '')), c => c.charCodeAt(0)));
    if (e === 'quoted-printable') return new TextDecoder(cs).decode(qpBytes(body));
    // 8bit or 7bit: the text was read as latin-1, so turn it back into bytes first
    if (cs === 'utf-8') return new TextDecoder('utf-8').decode(Uint8Array.from(body, c => c.charCodeAt(0) & 0xff));
  } catch { /* fall through to the raw body */ }
  return body;
}

function textPart(head: Record<string, string>, body: string, depth = 0): string {
  const ct = head['content-type'] || 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(ct);
  if (/multipart\//i.test(ct) && boundary && depth < 4) {
    const parts = body.split('--' + boundary[1]);
    let html = '';
    for (const p of parts.slice(1)) {
      if (p.startsWith('--')) break;
      const sub = splitHead(p.replace(/^\r?\n/, ''));
      const t = textPart(sub.head, sub.body, depth + 1);
      if (!t) continue;
      if (/text\/html/i.test(sub.head['content-type'] || '')) { if (!html) html = t; } else return t;
    }
    return html;
  }
  if (!/text\//i.test(ct)) return '';
  const charset = /charset="?([^";]+)"?/i.exec(ct);
  let t = decodeBody(body, head['content-transfer-encoding'], charset ? charset[1] : undefined);
  if (/text\/html/i.test(ct)) t = t.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return t;
}

export function readEml(data: Uint8Array): MailResult {
  let raw = '';
  const n = Math.min(data.length, 2_000_000);
  for (let i = 0; i < n; i += 8192) raw += String.fromCharCode(...data.subarray(i, Math.min(n, i + 8192)));
  const { head, body } = splitHead(raw);
  let date: string | undefined;
  if (head['date']) { const t = Date.parse(head['date']); if (Number.isFinite(t)) date = new Date(t).toISOString().slice(0, 10); }
  const utf = (s: string | undefined) => (s === undefined ? undefined : decodeWords(decodeBody(s, '8bit', 'utf-8')));
  return { from: utf(head['from']), to: utf(head['to']), subject: utf(head['subject']), date, text: textPart(head, body).trim().slice(0, 40000) };
}

/** Readable UTF-16 strings of an Outlook .msg file: the longest is the body, short ones give the subject. */
export function readMsg(data: Uint8Array): MailResult {
  const runs: string[] = [];
  let cur = '';
  const n = Math.min(data.length - 1, 3_000_000);
  for (let i = 0; i < n; i += 2) {
    const c = data[i] | (data[i + 1] << 8);
    if ((c >= 32 && c < 0xd800 && c !== 0xfffe && c !== 0xffff && (c < 127 || c >= 160)) || c === 10 || c === 13 || c === 9) cur += String.fromCharCode(c);
    else { if (cur.length >= 6) runs.push(cur); cur = ''; }
    if (runs.length > 4000) break;
  }
  if (cur.length >= 6) runs.push(cur);
  const noise = /^(__substg|__properties|__recip|__attach|__nameid|IPM\.|Root Entry|SMTP|EX$)/;
  const clean = runs.filter(r => !noise.test(r) && /[A-Za-zÅÄÖåäö]{3}/.test(r));
  let bodyText = '';
  for (const r of clean) if (r.length > bodyText.length) bodyText = r;
  const short = clean.filter(r => r !== bodyText && r.length <= 200);
  const from = short.find(r => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(r.trim()));
  const subject = short.find(r => r.trim().length >= 8 && !/@/.test(r) && /\s/.test(r.trim()));
  return { from, subject: subject ? subject.trim() : undefined, text: bodyText.trim().slice(0, 40000) };
}
