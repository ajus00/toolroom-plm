// Text helpers shared by the scan and the search: folding, tokenising and keyword matching that
// works for English, Swedish and German names, including compound words such as
// "verktygsritning" (tool drawing) or "Stanzwerkzeug".

const FOLD_MAP: Record<string, string> = {
  å: 'a', ä: 'a', ö: 'o', ü: 'u', é: 'e', è: 'e', ê: 'e', á: 'a', à: 'a', â: 'a', ó: 'o', ò: 'o', ô: 'o',
  í: 'i', ì: 'i', î: 'i', ú: 'u', ù: 'u', û: 'u', ñ: 'n', ç: 'c', ø: 'o', æ: 'ae', ß: 'ss', œ: 'oe',
};

/** Lower case, without diacritics. "Förfrågan" -> "forfragan", "Stückliste" -> "stuckliste". */
export function fold(s: string): string {
  let out = '';
  const low = s.toLowerCase();
  for (let i = 0; i < low.length; i++) {
    const c = low[i];
    const code = low.charCodeAt(i);
    if (code < 128) out += c;
    else if (FOLD_MAP[c] !== undefined) out += FOLD_MAP[c];
    else {
      const n = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      out += n;
    }
  }
  return out;
}

/** Splits "StripLayout_T2041-revB" into words: camel case, separators and case folding handled. */
export function nameTokens(s: string): string[] {
  const spaced = s
    .replace(/([a-zåäöü])([A-ZÅÄÖÜ])/g, '$1 $2')
    .replace(/([A-ZÅÄÖÜ]{2,})([A-ZÅÄÖÜ][a-zåäöü])/g, '$1 $2');
  return fold(spaced).split(/[^a-z0-9]+/).filter(Boolean);
}

/** Tokens of running text. Keeps things like "1.4301" and "dp800" whole. */
export function textTokens(s: string): string[] {
  return fold(s).split(/[^a-z0-9.]+/).map(t => t.replace(/^\.+|\.+$/g, '')).filter(Boolean);
}

export interface Bag {
  tokens: string[];
  set: Set<string>;
  spaced: string;   // " strip layout t2041 rev b "
  compact: string;  // "striplayoutt2041revb"
}

export function bag(s: string): Bag {
  const tokens = nameTokens(s);
  return { tokens, set: new Set(tokens), spaced: ' ' + tokens.join(' ') + ' ', compact: tokens.join('') };
}

export interface Keyword { raw: string; words: string[]; joined: string; w: number }

/** "strip layout^2.5" -> words [strip, layout], weight 2.5 */
export function parseKeyword(k: string): Keyword {
  const m = /^(.*?)(?:\^([\d.]+))?$/.exec(k)!;
  const words = fold(m[1]).split(/[^a-z0-9.]+/).filter(Boolean);
  return { raw: m[1], words, joined: words.join(''), w: m[2] ? parseFloat(m[2]) : 1 };
}

/**
 * How strongly a keyword is present in a name. 1 for a whole-word match, 0.85 when the keyword is
 * part of a compound word, 0 when absent. Short keywords (4 letters or fewer) only match whole
 * words, so "po" does not fire on "report" and "die" does not fire on "diesel".
 */
export function matchKeyword(b: Bag, k: Keyword): number {
  if (!k.words.length) return 0;
  if (k.words.length === 1) {
    const w = k.words[0];
    if (b.set.has(w)) return 1;
    if (w.length >= 5) {
      for (const t of b.tokens) if (t.length > w.length && t.includes(w)) return 0.85;
    }
    return 0;
  }
  if (b.spaced.includes(' ' + k.words.join(' ') + ' ')) return 1;
  if (k.joined.length >= 7 && b.compact.includes(k.joined)) return 0.9;
  return 0;
}

/** True if the folded text contains the folded phrase on word boundaries. */
export function hasPhrase(foldedText: string, foldedPhrase: string): boolean {
  let from = 0;
  for (;;) {
    const i = foldedText.indexOf(foldedPhrase, from);
    if (i < 0) return false;
    const before = i === 0 ? ' ' : foldedText[i - 1];
    const after = i + foldedPhrase.length >= foldedText.length ? ' ' : foldedText[i + foldedPhrase.length];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    from = i + 1;
  }
}

export function extOf(name: string): string {
  const low = name.toLowerCase();
  // Creo writes versioned files: part.prt.12, asm.asm.3, drawing.drw.7
  const creo = /\.(prt|asm|drw|frm|lay|sec)\.\d+$/.exec(low);
  if (creo) return creo[1];
  const i = low.lastIndexOf('.');
  if (i <= 0 || i === low.length - 1) return low.startsWith('.') ? low.slice(1) : '';
  return low.slice(i + 1);
}

export function stemOf(name: string): string {
  const creo = /^(.*)\.(prt|asm|drw|frm|lay|sec)\.\d+$/i.exec(name);
  if (creo) return creo[1];
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

const STOP = new Set(('the and for with from that this are was were have has not but you your our can will shall ' +
  'och att det som for med den till har inte var ett pa av om vid eller kan ska enligt ' +
  'der die das und ist nicht mit von fur auf dem den des ein eine als auch wird sind bei nach ' +
  'www http https com pdf page sida seite of in to is at by be or an as it on a i').split(' '));

/**
 * Informative tokens of a document text, most frequent first, for the search index. Drops stop
 * words, very short tokens and long numbers that are almost certainly not searchable identifiers.
 */
export function keywordsOf(text: string, max = 220): string {
  const counts = new Map<string, number>();
  for (const t of textTokens(text)) {
    if (t.length < 2 || t.length > 28) continue;
    if (STOP.has(t)) continue;
    if (/^\d+$/.test(t) && (t.length < 3 || t.length > 10)) continue;
    if (/^[\d.]+$/.test(t) && t.length < 3) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  const arr = [...counts.entries()];
  arr.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return arr.slice(0, max).map(e => e[0]).join(' ');
}

export function clamp(x: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, x)); }

export function titleCase(s: string): string {
  return s.replace(/\S+/g, w => (w.length > 3 && w === w.toUpperCase() && /[A-ZÅÄÖ]/.test(w) && !/\d/.test(w)) ? w[0] + w.slice(1).toLowerCase() : w);
}
