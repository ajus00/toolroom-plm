// Structure inference: which folders are tools (projects), which are customers, and which only
// organise. Tool shops rarely agree on one layout, so nothing is assumed about depth. The rules
// look at what a folder contains:
//
//   A folder is a project when at least two of its sub-folders are named like document types
//   ("CAD", "Offert", "Provning"), or when its name carries a number and it holds mixed material.
//   Folders above a project that are not generic ("Projects", "2023", "Archive") name the customer.
//   Files that sit in no project but share a number in their names are grouped into one.
//
// The result is a proposal. The user can turn any folder into a project or dissolve one, and the
// choice is remembered for every later scan.

import type { FileKind, LearnedRule } from '../types';
import type { Profile } from '../profile/types';
import { fold } from '../text';
import { findIds, splitNumberName, type IdHit } from './entities';
import type { Classifier } from './classify';

export interface ScanEntry { path: string; name: string; ext: string; kind: FileKind; size: number; mtime: number }

export interface ProjectGuess {
  key: string;              // folder path, or "id:<number>" for a group found by number
  dir?: string;
  number: string;
  name: string;
  customer?: string;
  program?: string;
  year?: number;
  virtual?: boolean;
  why: string;
  files: number[];          // indices into the entry list
}

export interface StructureResult {
  projects: ProjectGuess[];
  /** project key per entry index, undefined when the file belongs to no project */
  owner: (string | undefined)[];
  /** folders (paths) that only group projects */
  groups: string[];
}

interface DirNode {
  path: string;
  name: string;
  parent: DirNode | null;
  children: DirNode[];
  files: number[];
  total: number;
  kinds: Set<FileKind>;
  cat: string | null;       // document type the folder name speaks for
  id: IdHit | null;
  year: number | null;
  generic: boolean;
  catChildren: number;
  candidate: boolean;
  forced: boolean;
  forbidden: boolean;
}

function yearOf(name: string): number | null {
  const m = /^(?:\D{0,12})?((?:19|20)\d\d)(?:\D{0,12})?$/.exec(name.trim());
  if (!m) return null;
  const y = +m[1];
  return y >= 1990 && y <= 2040 ? y : null;
}

export function inferStructure(entries: ScanEntry[], profile: Profile, classifier: Classifier, rules: LearnedRule[] = [], rootLabel = ''): StructureResult {
  const generic = new Set(profile.genericFolders.map(fold));
  const forced = new Set(rules.filter(r => r.type === 'project-folder').map(r => r.pattern));
  const forbidden = new Set(rules.filter(r => r.type === 'not-project').map(r => r.pattern));

  // ---- build the folder tree
  const nodes = new Map<string, DirNode>();
  const mk = (path: string): DirNode => {
    let n = nodes.get(path);
    if (n) return n;
    const cut = path.lastIndexOf('/');
    const name = path === '' ? rootLabel : path.slice(cut + 1);
    const parent = path === '' ? null : mk(cut < 0 ? '' : path.slice(0, cut));
    n = { path, name, parent, children: [], files: [], total: 0, kinds: new Set(), cat: null, id: null, year: null, generic: false, catChildren: 0, candidate: false, forced: false, forbidden: false };
    nodes.set(path, n);
    if (parent) parent.children.push(n);
    return n;
  };
  const root = mk('');
  entries.forEach((e, i) => {
    const cut = e.path.lastIndexOf('/');
    const dir = cut < 0 ? '' : e.path.slice(0, cut);
    const n = mk(dir);
    n.files.push(i);
    for (let p: DirNode | null = n; p; p = p.parent) { p.total++; p.kinds.add(e.kind); }
  });

  // ---- describe each folder
  for (const n of nodes.values()) {
    if (n.path === '') { n.generic = true; continue; }
    const f = fold(n.name).replace(/[^a-z0-9]+/g, ' ').trim();
    n.year = yearOf(n.name);
    const words0 = f.split(' ').filter(Boolean);
    // "Gamla projekt" or "Offerter 2024": every word only organises
    const allGeneric = words0.length > 0 && words0.length <= 3 && words0.every(w => generic.has(w) || /^(19|20)\d\d$/.test(w));
    n.generic = generic.has(f) || allGeneric || n.year !== null || /^(19|20)\d\d\s?[-–]\s?(19|20)?\d\d$/.test(n.name.trim());
    const cats = classifier.folderCategories(n.name);
    // a folder is a document-type folder when its name is mostly that word, not a long title
    const words = f.split(' ').filter(Boolean).length;
    if (cats.length && cats[0].w >= 1.45 && words <= 4 && cats[0].cat !== 'other') n.cat = cats[0].cat;
    const ids = findIds(n.name);
    n.id = ids.length && ids[0].score >= 2 ? ids[0] : null;
    if (n.id && n.cat) n.cat = null;                             // "T-2041 tool" is a project, not a type folder
    n.forced = forced.has(n.path) || forced.has(f);
    n.forbidden = forbidden.has(n.path) || forbidden.has(f);
  }
  for (const n of nodes.values()) n.catChildren = n.children.filter(c => c.cat && !c.id).length;
  for (const n of nodes.values()) {
    if (n.forbidden) { n.candidate = false; continue; }
    if (n.forced) { n.candidate = true; continue; }
    if (n.cat || (n.generic && n.path !== '')) { n.candidate = false; continue; }
    const mixed = n.kinds.size >= 2 || n.total >= 3;
    n.candidate = n.catChildren >= 2 || (!!n.id && n.path !== '' && (n.catChildren >= 1 || mixed));
  }

  // ---- resolve nesting, top down
  const roots: DirNode[] = [];
  const groups: string[] = [];
  const nestedCandidates = (n: DirNode): number => {
    let c = 0;
    const walk = (d: DirNode) => {
      for (const ch of d.children) {
        if (ch.cat && !ch.forced) continue;                      // below a type folder: components, not projects
        if (ch.candidate) c++; else walk(ch);
      }
    };
    walk(n);
    return c;
  };
  const visit = (n: DirNode, inside: DirNode | null, underCat: boolean) => {
    let cur = inside;
    if (!inside) {
      if (n.candidate) {
        const nested = nestedCandidates(n);
        const isGroup = !n.forced && nested >= 2 && n.catChildren < 2 && n.files.length <= 3;
        if (isGroup) groups.push(n.path);
        else { roots.push(n); cur = n; }
      }
    } else if (n.forced || (!underCat && n.candidate && n.catChildren >= 2)) {
      roots.push(n); cur = n; underCat = false;
    }
    for (const ch of n.children) visit(ch, cur, cur ? underCat || (!!ch.cat && !ch.forced) : false);
  };
  visit(root, null, false);

  // ---- fallback for folders without numbers or type sub-folders: a folder that directly holds
  // mixed material is a project, unless it mainly holds other such folders (then it is a group)
  const hasRootBelow = new Set<DirNode>();
  for (const r of roots) for (let p = r.parent; p; p = p.parent) hasRootBelow.add(p);
  const isSoft = (n: DirNode): boolean => {
    if (n.path === '' || n.generic || n.cat || n.forbidden || hasRootBelow.has(n)) return false;
    const kinds = new Set(n.files.map(i => entries[i].kind));
    return (kinds.size >= 2 && n.files.length >= 2) || n.files.length >= 3;
  };
  const rootSet = new Set(roots);
  const softRoots = new Set<DirNode>();
  const softVisit = (n: DirNode) => {
    for (const ch of n.children) {
      if (rootSet.has(ch)) continue;
      const softKids = ch.children.filter(isSoft).length;
      if (isSoft(ch) && softKids < 2) { roots.push(ch); rootSet.add(ch); softRoots.add(ch); continue; }
      softVisit(ch);
    }
  };
  softVisit(root);

  // ---- assign files
  const owner: (string | undefined)[] = new Array(entries.length).fill(undefined);
  const rootOf = new Map<string, DirNode | null>();
  const isRoot = new Set(roots);
  const findRoot = (n: DirNode): DirNode | null => {
    const hit = rootOf.get(n.path);
    if (hit !== undefined) return hit;
    let r: DirNode | null = null;
    for (let p: DirNode | null = n; p; p = p.parent) if (isRoot.has(p)) { r = p; break; }
    rootOf.set(n.path, r);
    return r;
  };
  const byKey = new Map<string, ProjectGuess>();
  const projects: ProjectGuess[] = [];
  for (const r of roots) {
    const sn = splitNumberName(r.name);
    let customer: string | undefined, program: string | undefined, year: number | undefined;
    for (let p = r.parent; p && p.path !== ''; p = p.parent) {
      if (p.year !== null) { year = year ?? p.year; continue; }
      if (p.generic || p.cat) continue;
      if (p.id && p.id.score >= 3) { program = program ?? p.name; continue; }
      customer = p.name; break;
    }
    const why = r.forced ? 'you marked this folder as a project'
      : softRoots.has(r) ? `the folder directly holds ${r.files.length} files of mixed kinds`
      : r.catChildren >= 2 ? `${r.catChildren} sub-folders are named like document types`
        : `the name carries the number ${sn.number} and the folder holds mixed material`;
    const g: ProjectGuess = { key: r.path, dir: r.path, number: sn.number, name: sn.name || r.name, customer, program, year, why, files: [] };
    byKey.set(r.path, g);
    projects.push(g);
  }
  entries.forEach((e, i) => {
    const cut = e.path.lastIndexOf('/');
    const n = nodes.get(cut < 0 ? '' : e.path.slice(0, cut))!;
    const r = findRoot(n);
    if (r) { owner[i] = r.path; byKey.get(r.path)!.files.push(i); }
  });

  // ---- loose files that share a number form a project
  const loose = new Map<string, number[]>();
  entries.forEach((e, i) => {
    if (owner[i] !== undefined) return;
    const ids = findIds(e.name.replace(/\.[^.]+$/, ''));
    if (!ids.length || ids[0].score < 3) return;
    const list = loose.get(ids[0].id) || [];
    list.push(i);
    loose.set(ids[0].id, list);
  });
  for (const [id, list] of loose) {
    if (list.length < 2) continue;
    const kinds = new Set(list.map(i => entries[i].kind));
    if (kinds.size < 2 && list.length < 3) continue;
    const dirs = new Set(list.map(i => { const c = entries[i].path.lastIndexOf('/'); return c < 0 ? '' : entries[i].path.slice(0, c); }));
    // name: the words the files share besides the number
    const counts = new Map<string, number>();
    for (const i of list) {
      const stem = entries[i].name.replace(/\.[^.]+$/, '');
      for (const w of new Set(fold(stem).split(/[^a-z]+/).filter(t => t.length >= 4))) counts.set(w, (counts.get(w) || 0) + 1);
    }
    const shared = [...counts.entries()].filter(([, c]) => c >= Math.max(2, Math.ceil(list.length * 0.6))).map(([w]) => w).slice(0, 3);
    const g: ProjectGuess = {
      key: 'id:' + id, dir: dirs.size === 1 ? [...dirs][0] : undefined, number: id,
      name: shared.length ? shared.map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : id,
      virtual: true, why: `${list.length} files outside any project folder share the number ${id}`, files: list,
    };
    // customer from the nearest non-generic folder
    if (g.dir !== undefined) {
      for (let p: DirNode | null = nodes.get(g.dir) || null; p && p.path !== ''; p = p.parent) {
        if (p.year !== null) { g.year = g.year ?? p.year; continue; }
        if (p.generic || p.cat) continue;
        g.customer = p.name; break;
      }
    }
    for (const i of list) owner[i] = g.key;
    projects.push(g);
  }

  return { projects, owner, groups };
}
