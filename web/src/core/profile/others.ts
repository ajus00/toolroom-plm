// Two more profiles show how the same engine serves other engineer-to-order companies:
// injection moulds (close to press tools in how the work is organised) and a general profile for
// any company that builds one-off products, machines or fixtures to order.

import type { AttrDef, Category, Operation, Problem, Profile, ToolType } from './types';
import { BASE_CATEGORIES, BASE_GENERIC_FOLDERS, BASE_MATERIALS, BASE_PHASES, BASE_PROBLEMS, GENERIC_CHECKLISTS } from './base';

const CAD3 = { step: 1, stp: 1, sldprt: 1, ipt: 1, prt: 1, catpart: 1, x_t: 1, x_b: 1, igs: 1, iges: 1, sat: 1, jt: 1, par: 1, '3dm': 1, f3d: 1, stl: 0.8 };
const ASM = { sldasm: 3, iam: 3, catproduct: 3, asm: 3 };
const DRW = { slddrw: 2, idw: 2, dft: 2, catdrawing: 2, drw: 2, dwg: 1.5, dxf: 1 };

const COMMON_DESIGN: Category[] = [
  {
    id: 'part_cad', label: 'Part model', phase: 'inquiry', group: 'requirement',
    kw: ['part^1.5', 'parts^1.5', 'customer part^2', 'customer data^2', 'product^1.2', 'article^1.5', 'input^1', 'detalj^1.5', 'artikel^1.5', 'kunddata^2', 'underlag^1.5', 'teil^1.5', 'bauteil^1.5', 'kundendaten^2'],
    ext: CAD3, desc: 'The 3D model received from the customer.',
  },
  {
    id: 'part_drawing', label: 'Part drawing', phase: 'inquiry', group: 'requirement',
    kw: ['part drawing^2', 'customer drawing^2', 'drawing^1.2', 'drawings^1.2', 'detaljritning^2', 'kundritning^2', 'ritning^1.2', 'ritningar^1.2', 'kundenzeichnung^2', 'zeichnung^1.2'],
    ext: { ...DRW, pdf: 0.3 }, desc: 'The customer drawing with tolerances and requirements.',
  },
  {
    id: 'tool_cad', label: 'Design model', phase: 'design', group: 'design',
    kw: ['design^1.5', 'assembly^2', 'cad^1', '3d^1', 'model^1', 'konstruktion^1.5', 'sammanstallning^2', 'zusammenbau^2', 'baugruppe^2'],
    ext: { ...ASM, step: 0.6, stp: 0.6 }, desc: 'The 3D design: assemblies and complete models.',
  },
  {
    id: 'component', label: 'Component', phase: 'design', group: 'design',
    kw: ['component^1.5', 'components^1.5', 'insert^1.5', 'plate^1.2', 'delar^1', 'komponent^1.5', 'insats^1.5', 'einsatz^1.5', 'einzelteile^2'],
    ext: CAD3, desc: 'Single components of the design.',
  },
  {
    id: 'tool_drawing', label: 'Manufacturing drawing', phase: 'design', group: 'design',
    kw: ['manufacturing drawing^2.5', 'detail drawing^2', 'assembly drawing^2.5', 'shop drawing^2.5', 'tillverkningsritning^2.5', 'sammanstallningsritning^2.5', 'fertigungszeichnung^2.5', 'zusammenbauzeichnung^2.5'],
    ext: DRW, desc: 'Drawings the workshop builds from.',
  },
  {
    id: 'bom', label: 'Bill of materials', phase: 'design', group: 'design',
    kw: ['bom^2.5', 'bill of materials^2.5', 'parts list^2.5', 'part list^2.5', 'stycklista^2.5', 'inkopslista^2.5', 'stuckliste^2.5', 'teileliste^2'],
    cue: ['item no', 'pos', 'qty', 'quantity', 'antal', 'benamning', 'menge', 'benennung'],
    desc: 'What the product consists of.',
  },
  {
    id: 'standard_parts', label: 'Standard and purchased parts', phase: 'build', group: 'manufacture',
    kw: ['standard parts^2.5', 'catalogue^2', 'catalog^2', 'purchased^2', 'supplier^1.5', 'normalier^2.5', 'inkopsdetaljer^2.5', 'leverantor^1.5', 'normalien^2.5', 'kaufteile^2.5', 'lieferant^1.5', 'hasco^2.5', 'meusburger^2.5', 'misumi^2.5', 'strack^2.5', 'dme^2'],
    desc: 'Catalogue components and supplier documents.',
  },
  {
    id: 'nc', label: 'CAM and NC program', phase: 'build', group: 'manufacture',
    kw: ['cam^2', 'nc^2', 'cnc^2', 'toolpath^2', 'machining^1.5', 'milling^1.5', 'edm^2', 'beredning^2', 'frasning^1.5', 'gnistning^2', 'fertigung^1.5', 'erodieren^2'],
    ext: { nc: 6, tap: 6, mpf: 6, cnc: 6, iso: 5, gcode: 6, mcam: 6, hmc: 6, camproj: 6 },
    desc: 'CAM projects and NC programs.',
  },
  {
    id: 'simulation', label: 'Simulation', phase: 'design', group: 'design',
    kw: ['simulation^2', 'fea^2', 'fem^2', 'analysis^1.5', 'moldflow^2.5', 'moldex^2.5', 'cadmould^2.5', 'filling^1.5', 'simulering^2', 'berakning^1.5', 'berechnung^1.5'],
    ext: { inp: 3, odb: 6, cae: 5, mpi: 5, sdy: 5, udm: 4 },
    desc: 'Simulations and calculations.',
  },
  {
    id: 'tryout', label: 'Test and trial report', phase: 'tryout', group: 'verification',
    kw: ['tryout^2.5', 'trial^2', 'trials^2', 'test^1.5', 'test report^2', 't0^2', 't1^2', 't2^2', 'sampling^2', 'fat^2', 'sat^2', 'commissioning^2', 'provning^2.5', 'provkorning^2.5', 'provskott^2.5', 'test^1.5', 'erprobung^2.5', 'bemusterung^2.5', 'abmusterung^2.5', 'inbetriebnahme^2'],
    cue: ['observation', 'action taken', 'next trial', 'atgard', 'massnahme'],
    desc: 'What happened in each trial: observations, measurements, corrections.',
  },
];

const MOULD_TYPES: ToolType[] = [
  { id: 'two-plate', label: 'Two-plate mould', kw: ['two plate', '2 plate', 'tvaplatt', 'zweiplatten'] },
  { id: 'three-plate', label: 'Three-plate mould', kw: ['three plate', '3 plate', 'treplatt', 'dreiplatten'] },
  { id: 'hot-runner', label: 'Hot-runner mould', kw: ['hot runner', 'hotrunner', 'varmkanal', 'heisskanal'] },
  { id: 'multi-cavity', label: 'Multi-cavity mould', kw: ['multi cavity', 'cavities', 'flerfack', 'mehrfach'] },
  { id: 'insert', label: 'Insert or overmoulding tool', kw: ['overmould', 'overmold', 'insert mould', 'ingjutning', 'umspritzen'] },
  { id: 'prototype', label: 'Prototype mould', kw: ['prototype', 'proto', 'prototypverktyg', 'prototyp'] },
];

const MOULD_OPS: Operation[] = [
  { id: 'slide', label: 'Slide', group: 'auxiliary', kw: ['slide', 'slider', 'backe', 'schieber'] },
  { id: 'lifter', label: 'Lifter', group: 'auxiliary', kw: ['lifter', 'lyftare', 'schragschieber'] },
  { id: 'unscrew', label: 'Unscrewing', group: 'auxiliary', kw: ['unscrewing', 'unscrew', 'utskruvning', 'ausschrauben'] },
  { id: 'hotrunner', label: 'Hot runner', group: 'auxiliary', kw: ['hot runner', 'varmkanal', 'heisskanal'] },
  { id: 'conformal', label: 'Conformal cooling', group: 'auxiliary', kw: ['conformal', 'konturnara kylning', 'konturnahe kuhlung'] },
  { id: 'texture', label: 'Texture or polish', group: 'forming', kw: ['texture', 'texturing', 'polish', 'polering', 'etsning', 'narbung', 'politur'] },
];

const MOULD_PROBLEMS: Problem[] = [
  { id: 'warp', label: 'Warpage', kw: ['warpage', 'warp', 'skevhet', 'verzug'] },
  { id: 'sink', label: 'Sink marks', kw: ['sink mark', 'sink', 'sjunkmarke', 'einfallstelle'] },
  { id: 'flash', label: 'Flash', kw: ['flash', 'grad', 'skagg', 'grat'] },
  { id: 'short', label: 'Short shot', kw: ['short shot', 'ofylld', 'unvollstandig'] },
  { id: 'weld', label: 'Weld line', kw: ['weld line', 'knit line', 'sammanflytningslinje', 'bindenaht'] },
  { id: 'burn', label: 'Burn marks and venting', kw: ['burn mark', 'venting', 'brannmarke', 'avluftning', 'brenner', 'entluftung'] },
  { id: 'eject', label: 'Ejection problem', kw: ['ejection', 'sticking', 'utstotning', 'fastnar', 'entformung'] },
  ...BASE_PROBLEMS,
];

const MOULD_ATTRS: AttrDef[] = [
  { id: 'material', label: 'Plastic', type: 'text', group: 'part', facet: true, sim: 2 },
  { id: 'cavities', label: 'Cavities', type: 'number', group: 'tool', facet: true, sim: 1.5, step: 1 },
  { id: 'shotWeight', label: 'Shot weight', unit: 'g', type: 'number', group: 'part', sim: 1, step: 1 },
  { id: 'partL', label: 'Part length', unit: 'mm', type: 'number', group: 'part', sim: 1, step: 1 },
  { id: 'partW', label: 'Part width', unit: 'mm', type: 'number', group: 'part', sim: 1, step: 1 },
  { id: 'clampKN', label: 'Clamping force', unit: 'kN', type: 'number', group: 'press', facet: true, sim: 1.5, step: 10 },
  { id: 'press', label: 'Machine', type: 'text', group: 'press', facet: true },
  { id: 'cycle', label: 'Cycle time', unit: 's', type: 'number', group: 'press', step: 0.5 },
  { id: 'dieL', label: 'Mould length', unit: 'mm', type: 'number', group: 'tool', sim: 0.5, step: 10 },
  { id: 'dieW', label: 'Mould width', unit: 'mm', type: 'number', group: 'tool', sim: 0.5, step: 10 },
  { id: 'weight', label: 'Mould weight', unit: 'kg', type: 'number', group: 'tool', step: 10 },
  { id: 'toolSteel', label: 'Cavity steel', type: 'text', group: 'tool', facet: true },
  { id: 'lifeStrokes', label: 'Guaranteed shots', unit: 'shots', type: 'number', group: 'tool', step: 10000 },
  { id: 'volume', label: 'Annual volume', unit: 'parts', type: 'number', group: 'part', sim: 0.5, step: 1000 },
  { id: 'price', label: 'Sold price', type: 'number', group: 'commercial', step: 1000 },
  { id: 'hoursDesign', label: 'Design hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
  { id: 'hoursMake', label: 'Manufacturing hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
  { id: 'hoursTryout', label: 'Trial hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
  { id: 'designer', label: 'Responsible designer', type: 'text', group: 'project', facet: true },
  { id: 'delivery', label: 'Delivery date', type: 'date', group: 'project' },
];

const COMMON_SYNONYMS: string[][] = [
  ['quotation', 'quote', 'offer', 'offert', 'angebot'],
  ['inquiry', 'enquiry', 'rfq', 'forfragan', 'anfrage'],
  ['drawing', 'ritning', 'zeichnung'],
  ['part', 'detalj', 'artikel', 'teil', 'bauteil'],
  ['maintenance', 'underhall', 'wartung', 'service'],
  ['repair', 'reparation', 'reparatur'],
  ['bill of materials', 'bom', 'stycklista', 'stuckliste'],
  ['change', 'andring', 'anderung', 'ecr', 'eco'],
  ['customer', 'kund', 'kunde'],
  ['supplier', 'leverantor', 'lieferant'],
  ['meeting', 'mote', 'besprechung', 'minutes'],
  ['invoice', 'faktura', 'rechnung'],
  ['order', 'bestallning', 'bestellung'],
  ['photo', 'picture', 'bild', 'foto'],
  ['lesson', 'erfarenhet', 'erfahrung'],
];

export const injectionMoulds: Profile = {
  id: 'injection-moulds',
  label: 'Injection moulds',
  desc: 'Mould makers. The mould is the product; the plastic part is the requirement.',
  item: { one: 'Mould', many: 'Moulds' },
  part: { one: 'Part', many: 'Parts' },
  phases: BASE_PHASES,
  categories: [...COMMON_DESIGN, ...BASE_CATEGORIES],
  types: MOULD_TYPES,
  ops: MOULD_OPS,
  problems: MOULD_PROBLEMS,
  attrs: MOULD_ATTRS,
  checklists: GENERIC_CHECKLISTS,
  materials: [
    { id: 'pp', label: 'PP', family: 'other', rm: 30, kw: ['pp', 'polypropylene', 'polypropen'] },
    { id: 'abs', label: 'ABS', family: 'other', rm: 45, kw: ['abs'] },
    { id: 'pa6', label: 'PA6', family: 'other', rm: 80, kw: ['pa6', 'pa 6', 'pa66', 'pa 66', 'nylon', 'polyamid'] },
    { id: 'pc', label: 'PC', family: 'other', rm: 65, kw: ['pc', 'polycarbonate', 'polykarbonat'] },
    { id: 'pom', label: 'POM', family: 'other', rm: 65, kw: ['pom', 'acetal', 'delrin'] },
    { id: 'pe', label: 'PE', family: 'other', rm: 25, kw: ['hdpe', 'ldpe', 'polyethylene', 'polyeten'] },
  ],
  genericFolders: BASE_GENERIC_FOLDERS,
  synonyms: [...COMMON_SYNONYMS, ['mould', 'mold', 'form', 'formverktyg', 'werkzeug'], ['trial', 'tryout', 'provskott', 'bemusterung', 'abmusterung']],
};

export const generalProducts: Profile = {
  id: 'general',
  label: 'Machines, fixtures and one-off products',
  desc: 'Any company that designs and builds to order. Each job is the product.',
  item: { one: 'Product', many: 'Products' },
  part: { one: 'Requirement part', many: 'Requirement parts' },
  phases: BASE_PHASES,
  categories: [...COMMON_DESIGN, ...BASE_CATEGORIES],
  types: [
    { id: 'machine', label: 'Special machine', kw: ['machine', 'maskin', 'specialmaskin', 'maschine', 'sondermaschine'] },
    { id: 'fixture', label: 'Fixture or jig', kw: ['fixture', 'jig', 'fixtur', 'vorrichtung'] },
    { id: 'gauge', label: 'Gauge', kw: ['gauge', 'gage', 'kontrollfixtur', 'kontrollmall', 'lehre'] },
    { id: 'assembly', label: 'Assembly equipment', kw: ['assembly station', 'monteringsstation', 'montagevorrichtung'] },
    { id: 'product', label: 'Product', kw: ['product', 'produkt'] },
  ],
  ops: [],
  problems: BASE_PROBLEMS,
  attrs: [
    { id: 'material', label: 'Main material', type: 'text', group: 'part', facet: true, sim: 1 },
    { id: 'partL', label: 'Length', unit: 'mm', type: 'number', group: 'tool', sim: 1, step: 1 },
    { id: 'partW', label: 'Width', unit: 'mm', type: 'number', group: 'tool', sim: 1, step: 1 },
    { id: 'weight', label: 'Weight', unit: 'kg', type: 'number', group: 'tool', sim: 1, step: 1 },
    { id: 'price', label: 'Sold price', type: 'number', group: 'commercial', sim: 1, step: 1000 },
    { id: 'hoursDesign', label: 'Design hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
    { id: 'hoursMake', label: 'Manufacturing hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
    { id: 'hoursTryout', label: 'Test hours', unit: 'h', type: 'number', group: 'commercial', step: 1 },
    { id: 'designer', label: 'Responsible designer', type: 'text', group: 'project', facet: true },
    { id: 'delivery', label: 'Delivery date', type: 'date', group: 'project' },
  ],
  checklists: GENERIC_CHECKLISTS,
  materials: BASE_MATERIALS,
  genericFolders: BASE_GENERIC_FOLDERS,
  synonyms: COMMON_SYNONYMS,
};
