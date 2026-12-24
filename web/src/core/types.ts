// Data model of Toolroom PLM.
//
// The product is the TOOL (die, mould, fixture ...). The customer's part is a requirement the tool
// has to fulfil, so it is a separate record that tools point to. Everything else (stations, bill of
// materials, tryout loops, changes, maintenance, quotations, lessons) hangs on the tool.
//
// Every value that the folder scan filled in keeps its provenance (which file, which rule), so a
// user can always check where a number came from.

export type ID = string;

export type FileKind =
  | 'cad3d' | 'cad2d' | 'pdf' | 'sheet' | 'doc' | 'slide' | 'image' | 'video'
  | 'email' | 'text' | 'nc' | 'sim' | 'archive' | 'data' | 'other';

/** One piece of evidence behind a classification, shown to the user as "why". */
export interface Evidence {
  /** what kind of signal fired */
  s: 'ext' | 'name' | 'folder' | 'content' | 'table' | 'geometry' | 'learned' | 'context' | 'user';
  /** category it speaks for */
  c: string;
  /** weight added to that category */
  w: number;
  /** human readable reason, e.g. folder "Offerter" */
  t: string;
}

export interface Money { value: number; currency: string; label?: string }

export interface CadMeta {
  schema?: string;          // AP203 / AP214 / AP242
  system?: string;          // originating CAD system from the STEP header
  products?: string[];      // PRODUCT names
  bodies?: number;
  faces?: number;
  bbox?: [number, number, number]; // sorted, mm
  entities?: number;
}

/** Sheet metal features recognised from a part model (engine: Sheet Metal Feasibility Checker). */
export interface SheetFeatures {
  isSheet: boolean;
  t?: number;               // thickness, mm
  bends?: number;
  bendAngles?: number[];
  minBendR?: number;
  holes?: number;
  minHole?: number;         // smallest hole diameter, mm
  cutouts?: number;
  drawn?: boolean;          // has drawn (double-curved) walls
  flatL?: number;           // flat blank length, mm
  flatW?: number;
  flatArea?: number;        // mm2
  cutLength?: number;       // total cut length of the flat, mm
  score?: number;           // design-for-manufacture score 0..100
  verdict?: string;
  issues?: { code: string; sev: string; title: string }[];
  route?: string;           // cheapest process route at the default volume
  stations?: { op: string; name: string; F?: number }[];
  pressKN?: number;         // total press force estimate
  stripW?: number;
  stripPitch?: number;
  stripUtil?: number;
}

export interface DxfMeta {
  entities: number;
  layers: string[];
  bbox?: [number, number, number, number]; // minx, miny, maxx, maxy
  circles?: number;
  minCircleD?: number;
  cutLength?: number;       // summed length of lines, arcs, circles, polylines (mm if drawn in mm)
  texts?: number;
}

export interface TableMeta {
  kind: 'bom' | 'maintenance' | 'quote' | 'tryout' | 'generic';
  sheet?: string;
  headers: string[];
  rows: number;
}

export interface FileMeta {
  title?: string;
  pages?: number;
  ids?: string[];           // drawing / part / tool numbers found in name and text
  materials?: string[];     // material grades found
  thickness?: number[];     // sheet thicknesses found, mm
  amounts?: Money[];        // prices found (quotations, invoices)
  dates?: string[];         // ISO dates found in the text
  pressKN?: number;         // press force mentioned
  stations?: number;        // number of stations mentioned
  stripW?: number;          // strip width mentioned
  pitch?: number;           // feed pitch mentioned
  customer?: string;        // customer named in the text
  email?: { from?: string; to?: string; subject?: string; date?: string };
  cad?: CadMeta;
  sheet?: SheetFeatures;
  dxf?: DxfMeta;
  table?: TableMeta;
  img?: { w: number; h: number };
  ops?: string[];           // forming / cutting operations mentioned
  problems?: string[];      // problem terms mentioned (springback, burr ...)
  toolTypes?: string[];     // tool types mentioned (progressive die, draw die ...)
  flags?: string[];         // 'lost': the text says the job went to someone else
  cost?: { hoursDesign: number; hoursMake: number; hoursTryout: number; material: number; total: number; rate?: number; post?: boolean };
  quoteNo?: string;         // quotation number from a line such as "Offertnummer: Q24-031"
  leadWeeks?: number;       // delivery time in weeks after order
  deliveryWeek?: number;    // "Leverans vecka 28"
  lifeStrokes?: number;     // guaranteed tool life in strokes
  util?: number;            // material utilisation stated in a strip layout, %
  designer?: string;        // responsible designer named in the text
  setup?: { press?: string; shutH?: number; spm?: number; lube?: string };  // set-up sheet facts
  plan?: { name: string; start?: string; end?: string }[];                    // rows of a time plan
  change?: { desc?: string; weeks?: number; revTo?: string };                 // body of a change request
  meas?: { n: number; out: number };                                          // measurement sheet: dimensions and how many are out
  stationOps?: { op: string; name: string }[];                                // operations line of a strip layout, in order
  error?: string;           // extraction problem, shown in the review queue
}

export interface FileRec {
  id: ID;
  src: ID;                  // source id
  path: string;             // path inside the source, forward slashes, no leading slash
  name: string;
  ext: string;              // lower case, no dot
  dir: string;              // parent path ('' for the root)
  size: number;
  mtime: number;            // ms since epoch
  kind: FileKind;
  cat: string;              // category id from the profile
  conf: number;             // 0..1
  ev: Evidence[];
  locked?: boolean;         // category confirmed or set by the user
  ctx?: string[];           // context tags from folders (e.g. a photo inside "Provning" gets 'tryout')
  item?: ID;                // tool / product this file belongs to
  part?: ID;                // part this file describes
  rev?: string;             // revision parsed from the name
  revKey?: string;          // name without revision, groups revisions of one document
  latest?: boolean;         // false when a newer revision of the same document exists
  dup?: ID;                 // id of the first file with identical content
  sig?: string;             // content signature (size + sampled hash)
  meta?: FileMeta;
  kw?: string;              // informative content tokens for the search index
  hasText?: boolean;        // a text excerpt is stored in the 'texts' store
  hasThumb?: boolean;       // a thumbnail is stored in the 'thumbs' store
  state: 'ok' | 'missing';
  added: number;
  seen: number;             // scan run that last saw the file
}

export interface Source {
  id: ID;
  kind: 'native' | 'handle' | 'upload' | 'demo';
  label: string;
  root?: string;            // absolute path (desktop program only)
  added: number;
  lastScan?: number;
  stats?: { files: number; bytes: number; items: number; ms: number };
  exclude?: string[];       // folder names to skip
  scanVersion?: number;     // version of the readers that last read every file of this folder
}

/**
 * A row a person has worked on. `userKeys` lists the fields that were typed by hand: a scan may
 * rewrite every other field of the row from its file, never these.
 */
export interface Edited {
  userKeys?: string[]; editedBy?: string; editedAt?: number;
  /** identity of the row in the file it was read from, so a rescan finds it again after an edit */
  srcKey?: string;
}

export interface Prov {
  /** who set the value */
  by: 'scan' | 'user' | 'engine';
  user?: string;            // name of the person, when by is 'user'
  file?: ID;                // the file it was read from
  note?: string;            // e.g. 'folder name', 'quotation total', 'STEP geometry'
  at?: number;
}

export interface Station {
  no: number;
  op: string;               // operation id from the profile taxonomy
  desc?: string;
  forceKN?: number;
  note?: string;
}

export interface BomLine extends Edited {
  id: ID;
  pos?: string;
  name: string;
  qty?: number;
  kind?: 'make' | 'buy' | 'standard';
  material?: string;
  hardness?: string;
  coating?: string;
  supplier?: string;
  article?: string;
  wear?: boolean;           // wear part (punch, die insert ...) tracked in maintenance
  stock?: number;           // spare parts on the shelf
  lifeStrokes?: number;     // expected strokes per regrind / replacement
  cost?: number;
  note?: string;
  file?: ID;
}

export interface TryoutIssue extends Edited {
  id: ID;
  problem: string;          // problem id from the taxonomy, or free text
  desc: string;
  station?: number;
  cause?: string;
  action?: string;
  solved?: boolean;
  owner?: string;           // who takes the action
  due?: string;             // ISO date the action is promised for
}

export interface Tryout extends Edited {
  id: ID;
  loop: number;             // 1, 2, 3 ...
  date?: string;            // ISO date
  press?: string;
  result: 'open' | 'rework' | 'approved';
  planned?: string;         // ISO date the loop is planned for
  hours?: number;           // press hours of the loop
  reworkHours?: number;     // toolroom hours spent on the corrections after it
  meas?: { n: number; out: number };  // dimensions measured and how many were out of tolerance
  issues: TryoutIssue[];
  note?: string;
  files?: ID[];
}

export interface Change extends Edited {
  id: ID;
  no?: string;
  date?: string;
  origin: 'customer' | 'internal' | 'tryout' | 'production';
  title: string;
  desc?: string;
  status: 'requested' | 'approved' | 'implemented' | 'rejected';
  cost?: number;            // what the change costs to carry out
  days?: number;            // delay it causes, calendar days
  requestedBy?: string;
  revFrom?: string;         // part revision before and after
  revTo?: string;
  price?: number;           // price quoted to the customer for it
  chargeable?: boolean;     // the customer pays
  invoiced?: boolean;
  approvedDate?: string;    // customer approval, ISO date
  ref?: string;             // customer's reference for the approval
  files?: ID[];
}

export interface MaintEvent extends Edited {
  id: ID;
  date?: string;
  strokes?: number;         // stroke counter at the event
  type: 'preventive' | 'regrind' | 'repair' | 'breakdown' | 'inspection' | 'modification';
  component?: string;
  cause?: string;
  action?: string;
  downtimeH?: number;
  cost?: number;
  groundMm?: number;        // millimetres ground off at a regrind
  file?: ID;
}

export interface Quote extends Edited {
  id: ID;
  no?: string;
  date?: string;
  price?: number;
  currency?: string;
  hoursDesign?: number;
  hoursMake?: number;
  hoursTryout?: number;
  material?: number;        // purchased material and components
  leadWeeks?: number;
  outcome: 'open' | 'won' | 'lost' | 'withdrawn';
  reason?: string;          // why it was lost or won
  rate?: number;            // hourly rate of the calculation
  calcCost?: number;        // calculated cost: hours x rate + material
  validUntil?: string;      // ISO date
  followUp?: string;        // next follow-up, ISO date
  responsible?: string;
  actualCost?: number;      // filled in afterwards for quote accuracy
  actualHours?: number;
  actualDesign?: number;    // post-calculation, hours per kind
  actualMake?: number;
  actualTryout?: number;
  actualMaterial?: number;
  file?: ID;
  calcFile?: ID;            // the cost calculation behind the hours
  postFile?: ID;            // the post-calculation behind the actual figures
}

export interface Milestone extends Edited {
  id: ID;
  name: string;
  /** what the scan knows it as: inquiry, quote, order, design, build, tryout, approval, delivery */
  kind?: string;
  start?: string;           // planned start, ISO date
  due?: string;             // planned end
  began?: string;           // first document of this phase
  done?: string;
  dueFile?: ID;             // the time plan or order confirmation the planned dates were read from
  doneNote?: string;        // what the done date rests on
}

export interface CheckState { id: string; done: boolean; at?: number; by?: string; note?: string }

/** The product record. In the tooling profile this is one tool. */
export interface Item {
  id: ID;
  number: string;           // tool number
  name: string;
  type?: string;            // tool type id from the profile
  phase: string;            // lifecycle phase id from the profile
  customer?: string;
  parts: ID[];
  src?: ID;                 // source the folder belongs to
  dir?: string;             // folder inside the source
  attrs: Record<string, number | string | boolean | undefined>;
  prov: Record<string, Prov>;
  ops: string[];            // operations the tool performs
  stations: Station[];
  bom: BomLine[];
  tryouts: Tryout[];
  changes: Change[];
  maint: MaintEvent[];
  quotes: Quote[];
  milestones: Milestone[];
  checks: Record<string, CheckState[]>; // checklist id -> states
  tags: string[];
  notes?: string;
  strokes?: number;         // current stroke counter
  strokesAt?: string;       // ISO date the counter was read
  strokesBy?: string;
  phaseAt?: number;         // when the phase last changed
  removed?: string[];       // rows read from files that a person removed; the scan leaves them out
  start?: number;           // first file date
  end?: number;             // last file date
  created: number;
  updated: number;
  by: 'scan' | 'user';
  pinned?: boolean;
  archived?: boolean;
}

export interface Part {
  id: ID;
  number: string;
  name: string;
  rev?: string;
  customer?: string;
  material?: string;
  thickness?: number;
  volume?: number;          // parts per year
  feat?: SheetFeatures;
  bbox?: [number, number, number];
  prov: Record<string, Prov>;
  items: ID[];
  tags: string[];
  notes?: string;
  created: number;
  updated: number;
  by: 'scan' | 'user';
}

export interface Lesson {
  id: ID;
  title: string;
  body: string;
  kind: 'problem' | 'solution' | 'rule' | 'tip';
  origin: 'quotation' | 'design' | 'manufacture' | 'tryout' | 'production' | 'maintenance';
  problems: string[];       // problem taxonomy ids
  ops: string[];            // operations it concerns
  materials: string[];
  item?: ID;
  part?: ID;
  station?: number;
  impact?: 'low' | 'medium' | 'high';
  files?: ID[];
  created: number;
  updated: number;
  by: 'scan' | 'user';
}

export interface Press {
  id: ID;
  name: string;
  forceKN: number;
  bedL?: number;            // mm, feed direction
  bedW?: number;
  shutMin?: number;
  shutMax?: number;
  stroke?: number;
  spm?: number;
  feedW?: number;           // widest strip the feeder takes
  note?: string;
}

export interface Activity {
  id: ID;
  at: number;
  action: 'create' | 'update' | 'delete' | 'scan' | 'classify' | 'import' | 'restore' | 'link';
  entity: 'item' | 'part' | 'file' | 'lesson' | 'source' | 'vault' | 'press';
  ref?: ID;
  text: string;
  by?: string;               // who did it, from Settings > Your name
}

/** A correction the user made, replayed on every later scan. */
export interface LearnedRule {
  id: ID;
  type: 'folder' | 'token' | 'ext' | 'project-folder' | 'not-project';
  pattern: string;          // normalised folder name, file name token or extension
  cat?: string;
  made: number;
  hits?: number;
}

export interface SavedSearch { id: ID; name: string; q: string; made: number }

export interface VaultSettings {
  profile: string;
  company?: string;
  user?: string;
  currency: string;
  theme: 'auto' | 'light' | 'dark';
  simWeights?: Record<string, number>;
  perfWeights?: Record<string, number>;
  contentMaxMB: number;     // files larger than this are indexed by name only
  geometryMaxMB: number;    // STEP files larger than this are not meshed
  ignoreTemp: boolean;
  lang: 'en' | 'sv';
  onboarded?: boolean;
  /** cost per hour used where a calculation sheet states none */
  rates?: { design?: number; make?: number; tryout?: number };
  decimalComma?: boolean;   // CSV exports with a comma as decimal sign
}

export interface VaultMeta {
  id: 'vault';
  name: string;
  schema: number;
  created: number;
  settings: VaultSettings;
  rules: LearnedRule[];
  searches: SavedSearch[];
  presses: Press[];
  scanRun: number;
}

export const SCHEMA_VERSION = 1;
/** Raised when the readers learn to take more out of a file; an older folder is then offered a full rescan. */
export const SCAN_VERSION = 2;

export const DEFAULT_SETTINGS: VaultSettings = {
  profile: 'sheet-metal-tooling',
  currency: 'SEK',
  theme: 'auto',
  contentMaxMB: 40,
  geometryMaxMB: 12,
  ignoreTemp: true,
  lang: 'en',
};

let idCounter = 0;
/** Short unique id: time, counter and randomness, sortable by creation time. */
export function newId(prefix = ''): ID {
  idCounter = (idCounter + 1) % 1679616;
  const t = Date.now().toString(36);
  const c = idCounter.toString(36).padStart(4, '0');
  const r = Math.floor(Math.random() * 1679616).toString(36).padStart(4, '0');
  return prefix + t + c + r;
}
