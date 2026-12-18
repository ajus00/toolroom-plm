// Vocabulary shared by every profile: document types that any engineer-to-order company keeps,
// with the words that name them in English, Swedish and German. Words are matched after folding
// case and diacritics (å ä ö ü é ß), so "Förfrågan", "forfragan" and "FÖRFRÅGAN" are the same.

import type { Category, ChecklistDef, MaterialDef, Phase, Problem } from './types';

export const BASE_PHASES: Phase[] = [
  { id: 'inquiry', label: 'Inquiry', short: 'RFQ', desc: 'A request for quotation has arrived; nothing is promised yet.' },
  { id: 'quoted', label: 'Quoted', short: 'Quote', desc: 'A quotation has been sent and waits for the customer.' },
  { id: 'design', label: 'Design', short: 'Design', desc: 'The order is won; concept and detail design are under way.' },
  { id: 'build', label: 'Manufacture', short: 'Build', desc: 'Components are machined, bought and assembled.' },
  { id: 'tryout', label: 'Tryout', short: 'Tryout', desc: 'Test loops, measurements and corrections.' },
  { id: 'approved', label: 'Approved', short: 'Approved', desc: 'Accepted by the customer and handed over.' },
  { id: 'production', label: 'In production', short: 'Production', desc: 'Running; maintenance and changes are logged.' },
  { id: 'retired', label: 'Retired', short: 'Retired', desc: 'Scrapped, stored or replaced.', terminal: true },
  { id: 'lost', label: 'Quote lost', short: 'Lost', desc: 'Quoted but not ordered. Kept because the estimate is still knowledge.', terminal: true },
];

export const BASE_CATEGORIES: Category[] = [
  {
    id: 'rfq', label: 'Request for quotation', phase: 'inquiry', group: 'commercial',
    kw: ['rfq^2', 'rfi', 'inquiry^1.5', 'enquiry^1.5', 'request for quotation^2', 'quote request^2',
      'forfragan^2', 'offertforfragan^2', 'forfragning', 'anfrage^2', 'angebotsanfrage^2'],
    cue: ['request for quotation', 'please quote', 'kindly quote', 'vi ber er offerera', 'offertforfragan', 'bitte um angebot', 'wir bitten um ihr angebot'],
    desc: 'What the customer asked for: the inquiry, its attachments and deadlines.',
  },
  {
    id: 'quote', label: 'Quotation', phase: 'quoted', group: 'commercial',
    kw: ['quotation^2', 'quote^2', 'offer', 'offert^2', 'offerter^2', 'anbud^1.5', 'angebot^2', 'angebote^2', 'proposal', 'bid', 'tender'],
    cue: ['quotation no', 'quotation number', 'quote no', 'we are pleased to quote', 'validity of offer', 'terms of payment', 'terms of delivery',
      'offertnummer', 'offertnr', 'offert nr', 'giltighetstid', 'betalningsvillkor', 'leveransvillkor', 'vi tackar for er forfragan',
      'angebotsnummer', 'angebot nr', 'zahlungsbedingungen', 'lieferbedingungen', 'gultigkeit des angebots'],
    desc: 'The price and terms that were offered.',
  },
  {
    id: 'costing', label: 'Cost calculation', phase: 'quoted', group: 'commercial',
    kw: ['costing^2', 'cost calculation^2', 'calculation^1.5', 'estimate^1.5', 'cost estimate^2', 'budget', 'kalkyl^2', 'forkalkyl^2', 'efterkalkyl^2', 'kalkylering^2',
      'kalkulation^2', 'vorkalkulation^2', 'nachkalkulation^2', 'kostenschatzung'],
    cue: ['hourly rate', 'timpris', 'timkostnad', 'stundensatz', 'total hours', 'summa timmar', 'machine hours', 'maskintimmar', 'efterkalkyl', 'nachkalkulation'],
    desc: 'How the price was built up: hours, rates, purchased items. The post-calculation shows what it really cost.',
  },
  {
    id: 'order', label: 'Order and confirmation', phase: 'design', group: 'commercial',
    kw: ['purchase order^2', 'order^1.2', 'po', 'order confirmation^2', 'bestallning^2', 'inkopsorder^2', 'orderbekraftelse^2', 'ordererkannande^2', 'kundorder^2',
      'bestellung^2', 'auftragsbestatigung^2', 'auftrag^1.5', 'contract', 'avtal', 'kontrakt', 'vertrag'],
    cue: ['purchase order', 'order number', 'ordernummer', 'bestallningsnummer', 'bestellnummer', 'auftragsnummer', 'we hereby order', 'vi bestaller harmed'],
    desc: 'The customer order, the confirmation and contract terms.',
  },
  {
    id: 'invoice', label: 'Invoice and delivery note', phase: 'approved', group: 'commercial',
    kw: ['invoice^2', 'faktura^2', 'fakturor^2', 'rechnung^2', 'delivery note^2', 'foljesedel^2', 'lieferschein^2', 'packing list', 'packsedel', 'credit note', 'kreditnota'],
    cue: ['invoice number', 'fakturanummer', 'rechnungsnummer', 'att betala', 'amount due', 'ocr', 'bankgiro'],
    desc: 'Invoices, delivery notes and packing lists.',
  },
  {
    id: 'spec', label: 'Specification and standard', phase: 'inquiry', group: 'requirement',
    kw: ['specification^2', 'spec^1.5', 'specs^1.5', 'requirement^2', 'requirements^2', 'standard^1.2', 'standards^1.2', 'norm', 'guideline',
      'kravspecifikation^2', 'kravspec^2', 'krav', 'teknisk specifikation^2', 'specifikation^2',
      'lastenheft^2', 'pflichtenheft^2', 'spezifikation^2', 'anforderung^1.5', 'richtlinie'],
    cue: ['shall be', 'shall comply', 'scope of supply', 'technical requirements', 'ska uppfylla', 'tekniska krav', 'muss erfullen', 'lieferumfang'],
    desc: 'What must be fulfilled: customer standards, technical requirements, tolerances.',
  },
  {
    id: 'planning', label: 'Project plan', phase: 'design', group: 'general',
    kw: ['schedule^2', 'time plan^2', 'timeplan^2', 'timing plan^2', 'project plan^2', 'gantt^2', 'milestone', 'milestones',
      'tidplan^2', 'tidsplan^2', 'projektplan^2', 'planering^1.5', 'terminplan^2', 'zeitplan^2', 'projektplanung^2'],
    ext: { mpp: 6, mpx: 5, planner: 4 },
    cue: ['milestone', 'milstolpe', 'meilenstein', 'start date', 'finish date', 'startdatum', 'slutdatum'],
    desc: 'Schedules, Gantt charts and milestone lists.',
  },
  {
    id: 'change', label: 'Engineering change', phase: 'design', group: 'requirement',
    kw: ['ecr^2', 'eco^2', 'ecn^2', 'change request^2', 'change order^2', 'change notice^2', 'engineering change^2', 'change^1.2', 'changes^1.2', 'modification^1.5',
      'andring^2', 'andringar^2', 'andringsbegaran^2', 'andringsorder^2', 'andringsmeddelande^2', 'revidering^1.5',
      'anderung^2', 'anderungen^2', 'anderungsantrag^2', 'anderungsmitteilung^2'],
    cue: ['change request', 'reason for change', 'andringsbegaran', 'orsak till andring', 'anderungsantrag', 'grund der anderung', 'affected parts', 'berorda artiklar'],
    desc: 'Change requests and orders, with their reason, cost and effect on delivery.',
  },
  {
    id: 'measurement', label: 'Measurement report', phase: 'tryout', group: 'verification',
    kw: ['measurement^2', 'measurement report^2', 'measuring^1.5', 'inspection^1.5', 'inspection report^2', 'cmm^2', 'dimensional report^2', 'first article^2', 'fai^2', 'isir^2',
      'initial sample^2', 'sample report^2', 'cpk^1.5', 'capability^1.5',
      'matprotokoll^2', 'matrapport^2', 'matning^1.5', 'kontrollrapport^2', 'utfallsprov^2', 'utfallsprover^2', 'kontrollmatning^2', 'duglighet^1.5',
      'messprotokoll^2', 'messbericht^2', 'erstmusterprufbericht^2', 'empb^2', 'erstmuster^2', 'prufbericht^2', 'vermessung^1.5'],
    cue: ['nominal', 'upper tolerance', 'lower tolerance', 'deviation', 'measured value', 'avvikelse', 'uppmatt', 'ovre tolerans', 'undre tolerans', 'istwert', 'sollwert', 'abweichung', 'cpk', 'out of tolerance'],
    desc: 'Measured dimensions against the drawing: CMM reports, first article and initial sample reports.',
  },
  {
    id: 'approval', label: 'Approval and acceptance', phase: 'approved', group: 'verification',
    kw: ['approval^2', 'approved^1.5', 'acceptance^2', 'buyoff^2', 'buy off^2', 'sign off^2', 'signoff^2', 'ppap^2', 'psw^2', 'release^1.2', 'handover^1.5',
      'godkannande^2', 'godkand^1.5', 'slutgodkannande^2', 'overlamning^1.5', 'leveransgodkannande^2',
      'freigabe^2', 'abnahme^2', 'abnahmeprotokoll^2', 'ubergabe^1.5'],
    cue: ['part submission warrant', 'approved by', 'godkand av', 'freigegeben durch', 'acceptance protocol', 'hereby approved'],
    desc: 'Customer acceptance, PPAP and hand-over records.',
  },
  {
    id: 'quality', label: 'Quality and risk', phase: 'production', group: 'verification',
    kw: ['fmea^2', 'pfmea^2', 'dfmea^2', 'control plan^2', '8d^2', 'ncr^2', 'non conformance^2', 'nonconformance^2', 'complaint^2', 'claim^1.5', 'deviation^1.5', 'risk analysis^2', 'root cause^2',
      'kontrollplan^2', 'avvikelse^2', 'avvikelserapport^2', 'reklamation^2', 'riskanalys^2', 'felrapport^2',
      'abweichung^2', 'prufplan^2', 'risikoanalyse^2', 'fehlerbericht^2'],
    cue: ['severity', 'occurrence', 'detection', 'rpn', 'root cause', 'containment action', 'corrective action', 'grundorsak', 'korrigerande atgard', 'sofortmassnahme', 'ursachenanalyse'],
    desc: 'FMEA, control plans, 8D reports, deviations and complaints.',
  },
  {
    id: 'maintenance', label: 'Maintenance and repair', phase: 'production', group: 'operation',
    kw: ['maintenance^2', 'repair^2', 'repairs^2', 'service^1.5', 'service log^2', 'preventive^1.5', 'pm^1', 'regrind^2', 'sharpening^2', 'breakdown^2', 'overhaul^2', 'work order^1.5', 'history^1',
      'underhall^2', 'reparation^2', 'reparationer^2', 'verktygsunderhall^2', 'underhallslogg^2', 'slipning^1.5', 'omslipning^2', 'haveri^2', 'renovering^2', 'arbetsorder^1.5', 'historik^1',
      'wartung^2', 'instandhaltung^2', 'reparatur^2', 'nachschliff^2', 'nachschleifen^2', 'instandsetzung^2'],
    cue: ['strokes since', 'stroke counter', 'slagrakneverk', 'antal slag', 'hubzahl', 'reground', 'omslipad', 'nachgeschliffen', 'downtime', 'stopptid', 'stillstand', 'replaced', 'bytt', 'ersetzt'],
    desc: 'What happened to the product in service: preventive maintenance, regrinds, repairs, breakdowns.',
  },
  {
    id: 'manual', label: 'Instructions and documentation', phase: 'approved', group: 'operation',
    kw: ['manual^2', 'instruction^2', 'instructions^2', 'documentation^1.5', 'setup sheet^2', 'set up sheet^2', 'setup^1.2', 'operating^1.5', 'user guide^2', 'spare parts^2', 'spare part list^2',
      'instruktion^2', 'instruktioner^2', 'dokumentation^1.5', 'stallblad^2', 'stallinstruktion^2', 'skotselinstruktion^2', 'bruksanvisning^2', 'reservdelar^2', 'reservdelslista^2',
      'anleitung^2', 'betriebsanleitung^2', 'bedienungsanleitung^2', 'rustplan^2', 'einrichteblatt^2', 'ersatzteile^2', 'ersatzteilliste^2'],
    cue: ['safety instructions', 'sakerhetsforeskrifter', 'sicherheitshinweise', 'setting instructions', 'spare parts list', 'reservdelslista', 'ersatzteilliste'],
    desc: 'How to set up, run and look after the product: manuals, set-up sheets, spare-part lists.',
  },
  {
    id: 'photo', label: 'Photo and video', group: 'general',
    kw: ['photo^2', 'photos^2', 'picture^2', 'pictures^2', 'image^1.5', 'images^1.5', 'video^2', 'bild^2', 'bilder^2', 'foto^2', 'foton^2', 'kort^1', 'film^1.5', 'fotos^2', 'aufnahmen^1.5'],
    ext: { jpg: 3, jpeg: 3, png: 2.5, heic: 3.5, heif: 3.5, bmp: 2, tif: 1.5, tiff: 1.5, gif: 2, webp: 2.5, mp4: 4, mov: 4, avi: 4, mkv: 4, wmv: 4 },
    desc: 'Pictures and films. Their folder tells what they show (tryout, damage, assembly).',
  },
  {
    id: 'correspondence', label: 'Correspondence', group: 'general',
    kw: ['mail^2', 'mails^2', 'email^2', 'emails^2', 'e mail^2', 'correspondence^2', 'letter^1.5', 'mejl^2', 'epost^2', 'e post^2', 'korrespondens^2', 'brev^1.5', 'korrespondenz^2', 'schriftverkehr^2'],
    ext: { msg: 2.5, eml: 2.5, pst: 5, mbox: 5 },
    desc: 'E-mails and letters. Decisions are often buried here.',
  },
  {
    id: 'meeting', label: 'Meeting notes', group: 'general',
    kw: ['meeting^2', 'meetings^2', 'minutes^2', 'mom^1.5', 'notes^1.2', 'review^1.2', 'design review^2', 'kickoff^1.5', 'kick off^1.5',
      'mote^2', 'moten^2', 'motesprotokoll^2', 'motesanteckningar^2', 'anteckningar^1.5', 'genomgang^1.5', 'startmote^2', 'konstruktionsgenomgang^2',
      'besprechung^2', 'besprechungsprotokoll^2', 'protokoll^1', 'notizen^1.5'],
    cue: ['attendees', 'participants', 'action items', 'narvarande', 'deltagare', 'atgardslista', 'teilnehmer', 'nachste schritte', 'next meeting', 'nasta mote'],
    desc: 'Minutes, design reviews and action lists.',
  },
  {
    id: 'lessons', label: 'Lessons learned', group: 'knowledge',
    kw: ['lessons learned^2', 'lessons^2', 'lesson^2', 'experience^1.5', 'experiences^1.5', 'best practice^2', 'knowledge^1.5', 'post mortem^2', 'retrospective^2', 'know how^2',
      'erfarenhet^2', 'erfarenheter^2', 'erfarenhetsaterforing^2', 'lardomar^2', 'tips^1',
      'erfahrung^2', 'erfahrungen^2', 'erkenntnisse^2'],
    cue: ['lessons learned', 'what went well', 'what went wrong', 'next time', 'till nasta gang', 'erfarenhetsaterforing', 'beim nachsten mal'],
    desc: 'What the company learned and wants to remember.',
  },
  {
    id: 'material_cert', label: 'Material certificate', phase: 'build', group: 'verification',
    kw: ['certificate^2', 'cert^1.5', 'certs^1.5', 'mill cert^2', 'material certificate^2', 'datasheet^1.5', 'data sheet^1.5', 'materialcertifikat^2', 'certifikat^2', 'materialintyg^2', 'intyg^1.5', 'datablad^1.5',
      'werkszeugnis^2', 'materialzeugnis^2', 'abnahmeprufzeugnis^2', 'zeugnis^1.5', 'datenblatt^1.5'],
    cue: ['inspection certificate', 'en 10204', '3.1', 'heat number', 'chargennummer', 'chargenummer', 'charge no', 'chemical composition', 'kemisk sammansattning', 'chemische zusammensetzung'],
    desc: 'Mill certificates and material data sheets.',
  },
  {
    id: 'archive', label: 'Archive', group: 'general',
    kw: ['archive', 'backup', 'arkiv', 'old', 'gammalt', 'alt'],
    ext: { zip: 5, '7z': 5, rar: 5, tar: 5, gz: 5, tgz: 5 },
    desc: 'Compressed archives. Their content is not opened.',
  },
  {
    id: 'temp', label: 'Temporary and system', group: 'general',
    kw: [],
    ext: { tmp: 9, bak: 7, lck: 9, lock: 9, db: 4, ini: 6, ds_store: 9, log: 3, swp: 9, dmp: 8 },
    desc: 'Lock files, backups and system files. Skipped by default.',
  },
  {
    id: 'other', label: 'Not classified', group: 'general', kw: [],
    desc: 'Nothing spoke clearly for a type. These wait in the review queue.',
  },
];

export const BASE_GENERIC_FOLDERS = [
  'projects', 'project', 'projekt', 'projekte', 'jobs', 'job', 'jobb', 'orders', 'order', 'customers', 'customer', 'kunder', 'kund', 'kunden', 'kunde',
  'clients', 'client', 'archive', 'arkiv', 'archiv', 'active', 'aktiva', 'aktuella', 'aktuell', 'current', 'ongoing', 'pagaende', 'laufend', 'done', 'finished', 'completed',
  'klara', 'avslutade', 'fardiga', 'abgeschlossen', 'old', 'gamla', 'gammalt', 'alt', 'work', 'arbete', 'data', 'files', 'filer', 'documents', 'dokument', 'docs', 'shared',
  'gemensam', 'common', 'engineering', 'konstruktion', 'production', 'produktion', 'tooling', 'tools', 'verktyg', 'werkzeuge', 'dies', 'moulds', 'molds', 'formar',
  'misc', 'ovrigt', 'diverse', 'sonstiges', 'new', 'nya', 'neu', 'quotes', 'quotations', 'offerter', 'angebote', 'internal', 'internt', 'intern', 'server', 'public', 'home', 'users',
  'desktop', 'downloads', 'onedrive', 'dropbox', 'sharepoint', 'drive', 'volumes', 'mnt', 'demo', 'company', 'foretag',
  'lost', 'won', 'forlorade', 'forlorad', 'vunna', 'avbojda', 'verloren', 'gewonnen', 'templates', 'template', 'mallar', 'vorlagen', 'general', 'allmant', 'allgemein',
  'lopande', 'year', 'ar', 'jahr', 'all', 'alla', 'alle', 'other', 'ovriga', 'andere',
];

export const BASE_PROBLEMS: Problem[] = [
  { id: 'dimension', label: 'Dimension out of tolerance', kw: ['out of tolerance', 'dimensional', 'dimension', 'mattavvikelse', 'utanfor tolerans', 'mattfel', 'massabweichung', 'ausser toleranz'] },
  { id: 'surface', label: 'Surface defect', kw: ['scratch', 'scratches', 'surface defect', 'marks', 'impression', 'repor', 'repa', 'ytdefekt', 'tryckmarken', 'kratzer', 'oberflachenfehler', 'abdruck'] },
  { id: 'delay', label: 'Late delivery', kw: ['delay', 'delayed', 'late', 'forsening', 'forsenad', 'verzogerung', 'verspatet'] },
  { id: 'cost', label: 'Cost overrun', kw: ['overrun', 'over budget', 'overdrag', 'fordyring', 'kostenuberschreitung'] },
  { id: 'supplier', label: 'Supplier problem', kw: ['supplier problem', 'wrong delivery', 'leverantorsproblem', 'felleverans', 'lieferantenproblem'] },
];

export const BASE_MATERIALS: MaterialDef[] = [
  { id: 's235', label: 'S235', family: 'mild', rm: 400, rp: 235, kw: ['s235', 's235jr', 's235j2'] },
  { id: 's355', label: 'S355', family: 'hsla', rm: 520, rp: 355, kw: ['s355', 's355mc', 's355j2', 's355jr'] },
  { id: 'aisi304', label: '1.4301 (304)', family: 'stainless', rm: 620, rp: 260, kw: ['1.4301', 'aisi304', 'aisi 304', 'en1.4301', 'ss2333', 'x5crni18-10', '304l', '1.4307'] },
  { id: 'aisi316', label: '1.4404 (316L)', family: 'stainless', rm: 600, rp: 260, kw: ['1.4404', 'aisi316', 'aisi 316', '316l', '1.4401', 'ss2348'] },
  { id: 'al5754', label: 'EN AW-5754', family: 'aluminium', rm: 220, rp: 100, kw: ['5754', 'aw5754', 'en aw-5754', 'almg3'] },
  { id: 'al6082', label: 'EN AW-6082', family: 'aluminium', rm: 310, rp: 260, kw: ['6082', 'aw6082', 'en aw-6082', 'alsi1mgmn'] },
];

export const GENERIC_CHECKLISTS: ChecklistDef[] = [
  {
    id: 'quote-review', label: 'Quotation review', phase: 'inquiry',
    source: 'Low hit rates push planning into the quotation stage (Jonsson, Stolt and Elgh 2020); the list keeps the minimum inputs in view.',
    items: [
      { id: 'inputs', text: 'Model and drawing are the same revision', why: 'Engineers report working with outdated information 29 % of their time (Tech-Clarity survey, Boucher).' },
      { id: 'volume', text: 'Annual volume and lifetime are stated' },
      { id: 'similar', text: 'Similar earlier jobs were looked up', why: 'Reuse only happens when the designer knows the earlier job exists (Jonsson et al. 2021).' },
      { id: 'lessons', text: 'Lessons from those jobs were read' },
      { id: 'risks', text: 'Open risks are written into the quotation' },
      { id: 'delivery', text: 'Delivery date is checked against workload' },
    ],
  },
];
