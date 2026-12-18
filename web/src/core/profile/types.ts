// A profile adapts Toolroom PLM to one kind of company. It holds the vocabulary (what the product
// is called, which document types exist, which words name them in English, Swedish and German),
// the lifecycle, the attributes worth indexing and the checklists. The scan, the search and the
// screens read everything from the profile, so a new industry is a new profile, not new code.

export interface Category {
  id: string;
  label: string;
  /** lifecycle phase this kind of document belongs to */
  phase?: string;
  group: 'commercial' | 'requirement' | 'design' | 'manufacture' | 'verification' | 'operation' | 'knowledge' | 'general';
  /** words in file and folder names. "word^2" doubles the weight, "word^0.5" halves it */
  kw: string[];
  /** phrases in the document text that strongly indicate the category */
  cue?: string[];
  /** file extensions that speak for the category, with weight */
  ext?: Record<string, number>;
  desc?: string;
}

export interface ToolType { id: string; label: string; kw: string[] }

export interface Operation {
  id: string;
  label: string;
  /** process group after the DIN 8580 family */
  group: 'cutting' | 'bending' | 'drawing' | 'forming' | 'joining' | 'auxiliary';
  std?: string;
  kw: string[];
}

export interface Problem { id: string; label: string; kw: string[]; hint?: string }

export interface AttrDef {
  id: string;
  label: string;
  unit?: string;
  type: 'number' | 'text' | 'choice' | 'date';
  group: 'part' | 'strip' | 'press' | 'tool' | 'commercial' | 'project';
  choices?: string[];
  /** included in the similarity measure with this default weight */
  sim?: number;
  /** show as a facet in search */
  facet?: boolean;
  step?: number;
}

export interface Phase { id: string; label: string; short: string; desc: string; terminal?: boolean }

export interface ChecklistDef {
  id: string;
  label: string;
  phase: string;
  source: string;
  items: { id: string; text: string; why?: string }[];
}

export interface MaterialDef {
  id: string;
  label: string;
  /** family used for grouping and for similarity when the exact grade differs */
  family: 'mild' | 'hsla' | 'ahss' | 'uhss' | 'stainless' | 'aluminium' | 'copper' | 'other';
  rm: number;               // typical tensile strength, MPa
  rp?: number;              // typical yield strength, MPa
  shear?: number;           // shear strength / Rm
  kw: string[];             // spellings found in documents
}

export interface Profile {
  id: string;
  label: string;
  desc: string;
  item: { one: string; many: string };
  part: { one: string; many: string };
  phases: Phase[];
  categories: Category[];
  types: ToolType[];
  ops: Operation[];
  problems: Problem[];
  attrs: AttrDef[];
  checklists: ChecklistDef[];
  materials: MaterialDef[];
  /** folder names that only organise and never name a customer or a project */
  genericFolders: string[];
  /** cross-language synonym groups used to widen a search */
  synonyms: string[][];
}
