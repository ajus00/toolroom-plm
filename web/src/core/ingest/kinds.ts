// File kinds by extension: what a file physically is (a 3D model, a spreadsheet, a photo),
// before deciding what it means (a part model, a quotation, a tryout photo).

import type { FileKind } from '../types';

const K: Record<FileKind, string[]> = {
  cad3d: ['step', 'stp', 'p21', 'igs', 'iges', 'x_t', 'x_b', 'xmt_txt', 'sat', 'sab', 'jt', '3dxml', 'stl', '3mf', 'obj', 'sldprt', 'sldasm', 'ipt', 'iam',
    'prt', 'asm', 'catpart', 'catproduct', 'cgr', 'par', 'psm', '3dm', 'f3d', 'f3z', 'z3', 'wkf', 'top', 'neu', 'model', 'vda', 'easm', 'eprt', 'fcstd', 'brep', 'ifc', 'sldlfp'],
  cad2d: ['dxf', 'dwg', 'slddrw', 'idw', 'dft', 'catdrawing', 'drw', 'edrw', 'dwf', 'dwfx', 'hpgl', 'plt', 'mi'],
  pdf: ['pdf'],
  sheet: ['xlsx', 'xlsm', 'xls', 'xlsb', 'csv', 'tsv', 'ods', 'numbers'],
  doc: ['docx', 'doc', 'docm', 'odt', 'rtf', 'pages'],
  slide: ['pptx', 'ppt', 'pptm', 'odp', 'key'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff', 'webp', 'heic', 'heif', 'svg'],
  video: ['mp4', 'mov', 'avi', 'mkv', 'wmv', 'm4v', 'webm'],
  email: ['msg', 'eml', 'pst', 'mbox', 'oft'],
  text: ['txt', 'md', 'log', 'rtf', 'xml', 'json', 'yaml', 'yml', 'html', 'htm', 'ini', 'cfg'],
  nc: ['nc', 'tap', 'mpf', 'spf', 'cnc', 'iso', 'eia', 'min', 'ptp', 'gcode', 'ngc', 'h', 'i', 'mcam', 'mcx', 'hmc', 'esp', 'camproj', 'ncp', 'cls', 'apt'],
  sim: ['afd', 'afb', 'sim', 'k', 'key', 'dyn', 'd3plot', 'inp', 'odb', 'cae', 'df', 'fpx', 'erfh5', 'op2', 'bdf', 'fem', 'mpi', 'sdy', 'udm', 'rst', 'cdb'],
  archive: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2'],
  data: ['mpp', 'mpx', 'mdb', 'accdb', 'sqlite', 'db', 'bak', 'tmp', 'lck', 'lock', 'dat', 'bin'],
  other: [],
};

const EXT_KIND = new Map<string, FileKind>();
for (const kind of Object.keys(K) as FileKind[]) for (const e of K[kind]) if (!EXT_KIND.has(e)) EXT_KIND.set(e, kind);

export function kindOf(ext: string): FileKind { return EXT_KIND.get(ext) || 'other'; }

export const KIND_LABEL: Record<FileKind, string> = {
  cad3d: '3D model', cad2d: '2D drawing', pdf: 'PDF', sheet: 'Spreadsheet', doc: 'Document', slide: 'Presentation', image: 'Image', video: 'Video',
  email: 'E-mail', text: 'Text', nc: 'NC / CAM', sim: 'Simulation', archive: 'Archive', data: 'Data', other: 'Other',
};

/** CAD system a native file belongs to, for the "which systems do we use" insight. */
const SYSTEM: Record<string, string> = {
  sldprt: 'SOLIDWORKS', sldasm: 'SOLIDWORKS', slddrw: 'SOLIDWORKS', ipt: 'Inventor', iam: 'Inventor', idw: 'Inventor', catpart: 'CATIA', catproduct: 'CATIA', catdrawing: 'CATIA',
  par: 'Solid Edge', psm: 'Solid Edge', dft: 'Solid Edge', wkf: 'VISI', top: 'TopSolid', z3: 'ZW3D', f3d: 'Fusion', '3dm': 'Rhino', dwg: 'AutoCAD', fcstd: 'FreeCAD',
  step: 'STEP (neutral)', stp: 'STEP (neutral)', igs: 'IGES (neutral)', iges: 'IGES (neutral)', x_t: 'Parasolid (neutral)', x_b: 'Parasolid (neutral)', jt: 'JT (neutral)', dxf: 'DXF (neutral)',
  afd: 'AutoForm', mcam: 'Mastercam', hmc: 'hyperMILL',
};
export function systemOf(ext: string): string | undefined { return SYSTEM[ext]; }

/** Files that are noise for a product record: locks, office temp files, thumbnails. */
export function isTempName(name: string, ext: string): boolean {
  if (name.startsWith('~$') || name.startsWith('~') || name.startsWith('._')) return true;
  if (name === 'Thumbs.db' || name === 'desktop.ini' || name === '.DS_Store') return true;
  if (['tmp', 'lck', 'lock', 'swp', 'dmp', 'ds_store', 'crdownload', 'part'].includes(ext)) return true;
  if (/^~wrl\d+\.tmp$/i.test(name)) return true;
  if (/\.(bak|sldprt\.bak|~)$/i.test(name)) return true;
  return false;
}

/** Folders never worth scanning. */
export const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', '.git', '.svn', 'node_modules', '__pycache__', '.trash', '.tmp', '.cache', 'appdata', '.thumbnails', '@eadir', '#recycle']);

/** Kinds whose content can be read for text. */
export function isTextual(kind: FileKind, ext: string): boolean {
  if (kind === 'pdf' || kind === 'text') return true;
  if (kind === 'sheet') return ['xlsx', 'xlsm', 'csv', 'tsv', 'ods'].includes(ext);
  if (kind === 'doc') return ['docx', 'docm', 'odt', 'rtf'].includes(ext);
  if (kind === 'slide') return ['pptx', 'pptm', 'odp'].includes(ext);
  if (kind === 'email') return ['eml', 'msg'].includes(ext);
  if (kind === 'cad2d') return ext === 'dxf';
  if (kind === 'cad3d') return ['step', 'stp', 'p21'].includes(ext);
  if (kind === 'nc') return ['nc', 'tap', 'mpf', 'cnc', 'iso', 'gcode', 'ngc', 'h', 'min'].includes(ext);
  return false;
}
