#!/usr/bin/env python3
"""Builds the demo company folder that ships with Toolroom PLM.

The folder imitates the shared drive of a small tool shop: thirteen tool projects kept in three
different folder conventions, Swedish and English names mixed, loose quotations, old projects with
"final_final" files and copies. Every company, person, number and price in it is invented.

The part models are the sample STEP files of the Sheet Metal Feasibility Checker and of the
sheetmetal-fr project (both MIT, same author). Everything else is generated here, so the folder
can be rebuilt at any time:

    python3 tools/make_demo.py            # writes web/public/demo/demo-company.zip
    python3 tools/make_demo.py --folder X # also writes the plain folder to X

Needs: reportlab, openpyxl, python-docx, Pillow.
"""
import argparse, datetime as dt, hashlib, io, os, random, re, sys, unicodedata, zipfile

from reportlab.lib.pagesizes import A4, A3, landscape
from reportlab.pdfgen import canvas
from openpyxl import Workbook
from openpyxl.styles import Font
from docx import Document
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SAMPLES = os.path.join(HERE, 'demo-parts')
COMPANY = 'Demo Verktyg AB'

files = {}  # path -> (bytes, datetime)


def put(path, data, when):
    if isinstance(data, str):
        data = data.encode('utf-8')
    files[path] = (data, when)


def d(y, m, day):
    return dt.datetime(y, m, day, 10, 30, 0)


def days(when, n):
    return when + dt.timedelta(days=n)


# ---------------------------------------------------------------- writers

def pdf(title, lines, table=None, size=A4, footer=None):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=size, invariant=1)
    w, h = size
    c.setTitle(title)
    c.setFont('Helvetica-Bold', 16)
    c.drawString(50, h - 60, title)
    c.setFont('Helvetica', 9)
    c.drawString(50, h - 76, COMPANY + '  |  Verkstadsgatan 1, 555 55 Demostad')
    y = h - 110
    c.setFont('Helvetica', 11)
    for ln in lines:
        if ln == '':
            y -= 8
            continue
        if ln.startswith('# '):
            c.setFont('Helvetica-Bold', 12); c.drawString(50, y, ln[2:]); c.setFont('Helvetica', 11)
        else:
            c.drawString(50, y, ln)
        y -= 16
        if y < 80:
            c.showPage(); y = h - 60; c.setFont('Helvetica', 11)
    if table:
        y -= 6
        colw = (w - 100) / len(table[0])
        for ri, row in enumerate(table):
            c.setFont('Helvetica-Bold' if ri == 0 else 'Helvetica', 10)
            for ci, cell in enumerate(row):
                c.drawString(50 + ci * colw, y, str(cell))
            y -= 15
            if y < 80:
                c.showPage(); y = h - 60
    if footer:
        c.setFont('Helvetica', 8); c.drawString(50, 40, footer)
    c.save()
    return buf.getvalue()


def drawing_pdf(title, number, rev, facts, shape='bracket'):
    """A drawing-like A3 sheet: frame, a simple view, dimensions as text, title block."""
    buf = io.BytesIO()
    size = landscape(A3)
    c = canvas.Canvas(buf, pagesize=size, invariant=1)
    w, h = size
    c.setTitle(title)
    c.rect(20, 20, w - 40, h - 40)
    c.setLineWidth(1.2)
    if shape == 'cup':
        c.circle(330, 480, 120); c.circle(330, 480, 80)
        c.rect(650, 400, 240, 160)
    elif shape == 'strip':
        c.rect(120, 380, 900, 200)
        for i in range(9):
            c.line(120 + i * 100, 380, 120 + i * 100, 580)
            c.circle(140 + i * 100, 560, 6)
    else:
        c.rect(200, 400, 320, 180)
        c.circle(260, 450, 14); c.circle(460, 450, 14); c.circle(360, 530, 22)
        c.line(650, 400, 900, 400); c.line(900, 400, 900, 560)
    c.setFont('Helvetica', 10)
    y = 330
    for ln in facts:
        c.drawString(120, y, ln); y -= 15
    # title block
    bx, by = w - 420, 20
    c.rect(bx, by, 400, 120)
    c.setFont('Helvetica-Bold', 13); c.drawString(bx + 10, by + 95, title)
    c.setFont('Helvetica', 10)
    c.drawString(bx + 10, by + 75, 'Ritningsnummer / Drawing no: ' + number)
    c.drawString(bx + 10, by + 60, 'Rev: ' + rev)
    c.drawString(bx + 10, by + 45, 'Skala / Scale 1:1    Format A3')
    c.drawString(bx + 10, by + 30, COMPANY)
    c.save()
    return buf.getvalue()


def xlsx(sheets):
    wb = Workbook()
    first = True
    for name, rows in sheets:
        ws = wb.active if first else wb.create_sheet()
        ws.title = name
        first = False
        for r in rows:
            ws.append(r)
        for cell in ws[1]:
            cell.font = Font(bold=True)
    buf = io.BytesIO()
    wb.properties.created = dt.datetime(2024, 1, 1)
    wb.properties.modified = dt.datetime(2024, 1, 1)
    wb.save(buf)
    return buf.getvalue()


def docx(title, paras, table=None):
    doc = Document()
    doc.add_heading(title, 1)
    for p in paras:
        doc.add_paragraph(p)
    if table:
        t = doc.add_table(rows=len(table), cols=len(table[0]))
        for ri, row in enumerate(table):
            for ci, cell in enumerate(row):
                t.cell(ri, ci).text = str(cell)
    doc.core_properties.created = dt.datetime(2024, 1, 1)
    doc.core_properties.modified = dt.datetime(2024, 1, 1)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def photo(caption, seed):
    rnd = random.Random(seed)
    img = Image.new('RGB', (640, 480), (rnd.randint(60, 110), rnd.randint(70, 110), rnd.randint(70, 120)))
    dr = ImageDraw.Draw(img)
    for i in range(480):
        g = int(40 + 70 * i / 480)
        dr.line([(0, i), (640, i)], fill=(g + 20, g + 24, g + 30))
    for _ in range(5):
        x, y = rnd.randint(40, 500), rnd.randint(60, 360)
        dr.rectangle([x, y, x + rnd.randint(60, 180), y + rnd.randint(20, 80)], fill=(rnd.randint(150, 210),) * 3, outline=(40, 40, 40))
    for _ in range(6):
        x, y, r = rnd.randint(60, 580), rnd.randint(60, 420), rnd.randint(6, 16)
        dr.ellipse([x - r, y - r, x + r, y + r], fill=(30, 30, 34))
    dr.rectangle([0, 440, 640, 480], fill=(20, 20, 20))
    dr.text((12, 452), caption, fill=(240, 240, 240))
    buf = io.BytesIO()
    img.save(buf, 'JPEG', quality=70)
    return buf.getvalue()


def native(name, n=3000):
    """Stand-in for a native CAD file: the right name and a binary body. Indexed by name only."""
    h = hashlib.sha256(name.encode()).digest()
    out = bytearray(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')
    while len(out) < n:
        h = hashlib.sha256(h).digest(); out += h
    return bytes(out[:n])


def dxf_strip(number, width, pitch, stations, part_w, part_l):
    e = []
    def add(*pairs):
        for code, val in pairs:
            e.append(str(code)); e.append(str(val))
    add((0, 'SECTION'), (2, 'HEADER'), (9, '$INSUNITS'), (70, 4), (0, 'ENDSEC'))
    add((0, 'SECTION'), (2, 'ENTITIES'))
    L = pitch * stations
    def line(x1, y1, x2, y2, layer='STRIP'):
        add((0, 'LINE'), (8, layer), (10, x1), (20, y1), (11, x2), (21, y2))
    line(0, 0, L, 0); line(L, 0, L, width); line(L, width, 0, width); line(0, width, 0, 0)
    for i in range(stations):
        x0 = i * pitch
        line(x0, 0, x0, width, 'PITCH')
        add((0, 'CIRCLE'), (8, 'PILOT'), (10, x0 + pitch / 2), (20, width - 6), (40, 3))
        if i >= 1:
            m = min(part_w, pitch - 8) / 2
            cx, cy = x0 + pitch / 2, width / 2 - 2
            hl = min(part_l, width - 22) / 2
            add((0, 'LWPOLYLINE'), (8, 'PART'), (90, 4), (70, 1), (10, cx - m), (20, cy - hl), (10, cx + m), (20, cy - hl), (10, cx + m), (20, cy + hl), (10, cx - m), (20, cy + hl))
            if i >= 2:
                add((0, 'CIRCLE'), (8, 'PIERCE'), (10, cx), (20, cy), (40, 4))
        add((0, 'TEXT'), (8, 'TEXT'), (10, x0 + 3), (20, -8), (40, 4), (1, 'Steg %d' % (i + 1)))
    add((0, 'TEXT'), (8, 'TEXT'), (10, 0), (20, width + 14), (40, 6), (1, 'BANDLAYOUT %s' % number))
    add((0, 'TEXT'), (8, 'TEXT'), (10, 0), (20, width + 5), (40, 4), (1, 'Bandbredd %g mm  Matning %g mm  %d steg' % (width, pitch, stations)))
    add((0, 'ENDSEC'), (0, 'EOF'))
    return '\n'.join(e) + '\n'


def eml(frm, to, subject, date, body):
    return ('From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n'
            % (frm, to, subject, date.strftime('%a, %d %b %Y %H:%M:%S +0100'), body))


def step(sample, label):
    """A sample part under the name it has in this project (file name and PRODUCT name in the header)."""
    with open(os.path.join(SAMPLES, sample), 'r', encoding='utf-8') as f:
        text = f.read()
    safe = unicodedata.normalize('NFKD', label).encode('ascii', 'ignore').decode().replace("'", '')
    text = text.replace("'Open CASCADE Shape Model'", "'%s'" % safe, 1)
    text = re.sub(r"'Open CASCADE STEP translator [^']*'", "'%s'" % safe, text)
    return text.encode('utf-8')


# ---------------------------------------------------------------- the company

P = [
    dict(no='V-2301', name='Fästvinkel', en='Mounting bracket', cust='Alfa Outdoor AB', pno='AO-10234', sample='l-bracket.step', mat='S355MC', t=2.0, typ='Följdverktyg',
         st=6, sw=118, pitch=45, kn=420, price=412000, hd=120, hm=410, ht=46, start=d(2023, 1, 16), style='sv', phase='production',
         loops=2, ops='Pilothål, hålning, urklipp, bockning 90°, kalibrering, avklipp', designer='L. Demosson'),
    dict(no='V-2305', name='U-profil', en='U channel', cust='Beta Automotive AB', pno='BA-5512', sample='u_channel.step', mat='DP600', t=1.5, typ='Följdverktyg',
         st=8, sw=166, pitch=104, kn=980, price=585000, hd=170, hm=560, ht=60, start=d(2023, 3, 6), style='sv', phase='production',
         loops=4, ops='Pilothål, hålning, urklipp, förbockning, bockning, kalibrering, tomsteg, avklipp', designer='M. Exempel'),
    dict(no='V-2312', name='Z-konsol', en='Z bracket', cust='Gamma Lighting AB', pno='GL-7781', sample='z-bracket.step', mat='DC01', t=1.5, typ='Följdverktyg',
         st=5, sw=72, pitch=34, kn=190, price=298000, hd=85, hm=300, ht=28, start=d(2023, 9, 4), style='sv', phase='production',
         loops=1, ops='Pilothål, hålning, bockning, bockning, avklipp', designer='L. Demosson'),
    dict(no='V-2402', name='Djupdragen kopp', en='Drawn cup', cust='Delta Appliance AB', pno='DA-3090', sample='drawn-cup.step', mat='DC04', t=1.0, typ='Dragverktyg',
         st=4, sw=134, pitch=125, kn=420, price=455000, hd=140, hm=430, ht=70, start=d(2024, 1, 22), style='sv', phase='approved',
         loops=3, ops='Konturklipp, djupdragning, omdragning, kantklipp och hålning', designer='M. Exempel'),
    dict(no='V-2407', name='Tråg', en='Tray', cust='Epsilon Furniture AB', pno='EF-2207', sample='tray.step', mat='DC01', t=1.2, typ='Enstegsverktyg',
         st=3, sw=226, pitch=156, kn=520, price=268000, hd=70, hm=250, ht=30, start=d(2024, 8, 5), style='flat', phase='tryout',
         loops=1, ops='Konturklipp, hålning, bockning', designer='L. Demosson'),
    dict(no='24-112', name='Mounting plate', en='Mounting plate', cust='Gamma Lighting AB', pno='GL-8102', sample='flat_plate.step', mat='1.4301', t=2.0, typ='Compound die',
         st=1, sw=140, pitch=84, kn=760, price=186000, hd=40, hm=170, ht=14, start=d(2024, 5, 13), style='en', phase='approved',
         loops=1, ops='Blanking and piercing in one stroke', designer='M. Exempel'),
    dict(no='V-2411', name='Falsad konsol', en='Hemmed bracket', cust='Alfa Outdoor AB', pno='AO-11871', sample='hemmed_bracket.step', mat='HC340LA', t=1.0, typ='Följdverktyg',
         st=9, sw=128, pitch=44, kn=380, price=538000, hd=160, hm=520, ht=55, start=d(2024, 10, 7), style='sv', phase='design',
         loops=0, ops='Pilothål, hålning, urklipp, förbockning, tomsteg, falsning, bockning, kalibrering, avklipp', designer='L. Demosson'),
    dict(no='V-2415', name='Fäste med prägling', en='Bracket with embossing', cust='Beta Automotive AB', pno='BA-6120', sample='mixed_features.step', mat='DP780', t=1.2, typ='Följdverktyg',
         st=10, sw=120, pitch=108, kn=1450, price=742000, hd=210, hm=690, ht=80, start=d(2024, 9, 30), style='sv', phase='build',
         loops=0, ops='Pilothål, hålning, prägling, urklipp, tomsteg, bockning, bockning, kalibrering, tomsteg, avklipp', designer='M. Exempel'),
]

TREE = {'sv': dict(rfq='01 Förfrågan', quote='02 Offert', order='03 Order', design='04 Konstruktion', strip='04 Konstruktion/Bandlayout', cad='04 Konstruktion/CAD',
                   dwg='04 Konstruktion/Ritningar', make='05 Tillverkning', tryout='06 Provning', deliver='07 Leverans', maint='08 Underhåll'),
        'en': dict(rfq='RFQ', quote='Quotation', order='Order', design='Design', strip='Design/Strip layout', cad='Design/3D', dwg='Design/Drawings',
                   make='Manufacturing', tryout='Tryout', deliver='Delivery', maint='Maintenance')}

ISSUES = {
    'V-2301': [(1, 'Grad på avklippskant över 0,15 mm', 6, 'För stor klippspalt i avklipp', 'Ny dyna med 8 % spalt', 'Åtgärdad'),
               (1, 'Vinkel 91,5° i stället för 90°', 4, 'Återfjädring', 'Överbockning 1,5° i steg 4', 'Åtgärdad'),
               (2, 'Butsar följer med upp i steg 2', 2, 'Butsuppdragning', 'Butshållare i dyna', 'Åtgärdad')],
    'V-2305': [(1, 'Återfjädring 4° på båda flänsar', 5, 'DP600, för liten överbockning', 'Överbockning och kalibrering med kil', 'Delvis'),
               (2, 'Spricka i radie vid förbockning', 4, 'För liten radie för DP600', 'Radie ökad från 1,5 till 2,5 mm', 'Åtgärdad'),
               (3, 'Påkletning på bockstål', 5, 'Obelagd stålkvalitet', 'Bockstål belagt med PVD', 'Åtgärdad'),
               (3, 'Bandet lyfter inte fritt, felmatning', 3, 'Lyftare för svaga', 'Starkare lyftare, 2 extra', 'Åtgärdad'),
               (4, 'Återfjädring 1° kvar', 6, 'Materialvariation mellan coils', 'Justerbar kalibrering i steg 6', 'Åtgärdad')],
    'V-2312': [(1, 'Liten grad vid hål Ø4', 2, 'Sliten stämpel från start', 'Stämpel bytt', 'Åtgärdad')],
    'V-2402': [(1, 'Veck i flänsen', 2, 'För lågt tillhållartryck', 'Tillhållartryck ökat, dragvulst', 'Åtgärdad'),
               (2, 'Spricka i bottenradie', 2, 'Dragförhållande för högt i första drag', 'Stämpelradie ökad, smörjning ändrad', 'Åtgärdad'),
               (3, 'Förtunning 22 % i vägg', 3, 'Omdragning för hård', 'Dragspalt justerad', 'Åtgärdad')],
    'V-2407': [(1, 'Skevhet efter bockning', 3, 'Ojämn återfjädring i långa flänsar', 'Kalibrering planeras', 'Öppen')],
    '24-112': [(1, 'Burr on outer contour above 0.1 mm', 1, 'Clearance too small for stainless', 'Clearance increased to 6 % per side', 'Closed')],
}

MAINT = {
    'V-2301': [(120, 60000, 'Förebyggande', 'Klippstämplar steg 2', '', 'Slipning 0,2 mm', 2.0, 3800), (260, 125000, 'Slipning', 'Avklippsdyna', 'Grad', 'Slipning 0,3 mm', 3.0, 5200),
               (410, 190000, 'Förebyggande', 'Alla klippande delar', '', 'Slipning och kontroll', 4.0, 6900), (520, 240000, 'Reparation', 'Pilotstift', 'Brott vid felmatning', 'Byte av 2 pilotstift', 1.5, 2400)],
    'V-2305': [(90, 30000, 'Reparation', 'Bockstål steg 5', 'Påkletning', 'Polering och ny beläggning', 6.0, 14500), (150, 52000, 'Haveri', 'Hålstämpel Ø5', 'Stämpelbrott', 'Byte stämpel och dynbussning', 9.0, 11800),
               (210, 80000, 'Slipning', 'Klippstämplar', 'Grad', 'Slipning 0,3 mm', 4.0, 6100), (300, 104000, 'Haveri', 'Lyftare', 'Fjäderbrott, felmatning', 'Nya fjädrar och givare', 12.0, 18900),
               (380, 131000, 'Reparation', 'Kalibrering steg 6', 'Återfjädring utanför tolerans', 'Justering av kil', 5.0, 7300)],
    'V-2312': [(200, 150000, 'Förebyggande', 'Klippande delar', '', 'Slipning 0,2 mm', 2.0, 3100), (330, 310000, 'Förebyggande', 'Klippande delar', '', 'Slipning 0,2 mm', 2.0, 3100)],
}


ACTUAL = {'V-2301': (115, 420, 58, 42000), 'V-2305': (214, 702, 148, 61000), 'V-2312': (80, 290, 24, 29000), 'V-2402': (150, 445, 112, 47000), '24-112': (38, 160, 12, 18000)}
RATE = 590   # internal cost per hour, SEK


def project(p):
    no, st = p['no'], p['style']
    y = p['start'].year
    tr = TREE['en' if st == 'en' else 'sv']
    if st == 'sv':
        base = 'Projekt/%d/%s %s %s' % (y, no, p['name'], p['cust'].split()[0])
    elif st == 'en':
        base = 'Projekt/%d/%s %s %s' % (y, no, p['name'], p['cust'].split()[0])
    else:
        base = 'Projekt/%d/%s_%s_%s' % (y, no, p['name'], p['cust'].split()[0])
    def at(key, name):
        return base + '/' + name if st == 'flat' else base + '/' + tr[key] + '/' + name
    t0 = p['start']
    sv = st != 'en'
    order = ['rfq', 'quoted', 'design', 'build', 'tryout', 'approved', 'production']
    reached = lambda ph: order.index(p['phase']) >= order.index(ph)
    facts = ['Material: %s' % p['mat'], ('Plåttjocklek: %.1f mm' if sv else 'Sheet thickness: %.1f mm') % p['t'],
             ('Artikelnummer: %s' if sv else 'Part number: %s') % p['pno'], ('Årsvolym: 120 000 st' if sv else 'Annual volume: 120 000 pcs'),
             'Generella toleranser ISO 2768-mK' if sv else 'General tolerances ISO 2768-mK']
    # inquiry
    put(at('rfq', '%s_%s_revA.step' % (p['pno'], p['en'].replace(' ', '_'))), step(p['sample'], '%s %s rev A' % (p['pno'], p['en'])), t0)
    put(at('rfq', '%s %s rev A.pdf' % (p['pno'], p['name'] if sv else p['en'])), drawing_pdf((p['name'] if sv else p['en']), p['pno'], 'A', facts, 'cup' if 'cup' in p['sample'] else 'bracket'), t0)
    put(at('rfq', ('Förfrågan %s.eml' if sv else 'RFQ %s.eml') % p['pno']),
        eml('inkop@%s.example' % p['cust'].split()[0].lower(), 'offert@demoverktyg.example', ('Förfrågan verktyg för %s %s' if sv else 'Request for quotation, tool for %s %s') % (p['pno'], p['name'] if sv else p['en']), t0,
            ('Hej,\n\nVi ber om offert på ett pressverktyg för artikel %s (%s).\nMaterial %s, tjocklek %.1f mm. Årsvolym 120 000 st, livslängd 5 år.\nOffert önskas senast om två veckor.\n\nMed vänlig hälsning\nInköp, %s' if sv else
             'Hello,\n\nPlease quote a press tool for part %s (%s).\nMaterial %s, thickness %.1f mm. Annual volume 120 000 pcs, lifetime 5 years.\n\nBest regards\nPurchasing, %s') % (p['pno'], p['name'] if sv else p['en'], p['mat'], p['t'], p['cust'])), t0)
    # quotation
    tq = days(t0, 9)
    rate = RATE
    mtrl = int(round(p['price'] * 0.10, -2))
    def calc_rows(hd, hm, ht, mt):
        return [['Aktivitet', 'Timmar', 'Timkostnad', 'Kostnad'] if sv else ['Activity', 'Hours', 'Rate', 'Cost'],
                ['Konstruktion' if sv else 'Design', hd, rate, hd * rate], ['Tillverkning' if sv else 'Manufacturing', hm, rate, hm * rate],
                ['Provning' if sv else 'Tryout', ht, rate, ht * rate], ['Material och komponenter' if sv else 'Material and components', '', '', mt],
                ['Summa' if sv else 'Total', hd + hm + ht, '', (hd + hm + ht) * rate + mt]]
    cost_rows = calc_rows(p['hd'], p['hm'], p['ht'], mtrl)
    put(at('quote', ('Kalkyl_%s.xlsx' if sv else 'Cost calculation %s.xlsx') % no), xlsx([('Kalkyl' if sv else 'Calculation', cost_rows)]), tq)
    qlines = [('Offertnummer: Q-%s' if sv else 'Quotation no: Q-%s') % no, ('Datum: %s' if sv else 'Date: %s') % tq.strftime('%Y-%m-%d'), ('Kund: %s' if sv else 'Customer: %s') % p['cust'], '',
              ('Verktyg: %s för %s %s' if sv else 'Tool: %s for %s %s') % (p['typ'], p['pno'], p['name'] if sv else p['en']),
              ('Verktygsnummer: %s' if sv else 'Tool number: %s') % no, 'Material: %s, %.1f mm' % (p['mat'], p['t']),
              ('Antal steg: %d' if sv else 'Number of stations: %d') % p['st'], ('Bandbredd %d mm, matning %d mm' if sv else 'Strip width %d mm, pitch %d mm') % (p['sw'], p['pitch']),
              ('Presskraft: %d kN' if sv else 'Press force: %d kN') % p['kn'], '',
              ('Pris: %s SEK exkl. moms' if sv else 'Price: %s SEK excl. VAT') % format(p['price'], ',').replace(',', ' '),
              ('Leveranstid: 14 veckor efter order' if sv else 'Delivery time: 14 weeks after order'), ('Betalningsvillkor: 30 dagar netto' if sv else 'Payment terms: 30 days net'),
              ('Garanterad livslängd: 1 000 000 slag' if sv else 'Guaranteed tool life: 1 000 000 strokes')]
    put(at('quote', ('Offert_%s_%s.pdf' if sv else 'Quotation %s %s.pdf') % (no, p['cust'].split()[0])), pdf('Offert' if sv else 'Quotation', qlines), tq)
    if not reached('design'):
        return
    to = days(t0, 24)
    put(at('order', ('Orderbekräftelse %s.pdf' if sv else 'Order confirmation %s.pdf') % no),
        pdf('Orderbekräftelse' if sv else 'Order confirmation', [('Ordernummer: PO-%d' if sv else 'Purchase order: PO-%d') % (40000 + int(no[-3:])), ('Kund: %s' if sv else 'Customer: %s') % p['cust'],
            ('Verktyg %s enligt offert Q-%s' if sv else 'Tool %s according to quotation Q-%s') % (no, no), ('Ordervärde: %s SEK' if sv else 'Order value: %s SEK') % format(p['price'], ',').replace(',', ' '),
            ('Datum: %s' if sv else 'Date: %s') % to.strftime('%Y-%m-%d'), ('Leverans vecka %d' if sv else 'Delivery week %d') % days(to, 98).isocalendar()[1]]), to)
    put(at('order', 'Tidplan %s.xlsx' % no if sv else 'Time plan %s.xlsx' % no), xlsx([('Tidplan', [['Aktivitet', 'Start', 'Klar'], ['Konstruktion', days(to, 3).date().isoformat(), days(to, 52).date().isoformat()],
                                                                 ['Tillverkning', days(to, 53).date().isoformat(), days(to, 76).date().isoformat()], ['Provning', days(to, 77).date().isoformat(), days(to, 94).date().isoformat()],
                                                                 ['Leverans', days(to, 98).date().isoformat(), days(to, 98).date().isoformat()]])]), to)
    # design
    tdz = days(t0, 40)
    for rev, off in (('A', 0), ('B', 9)):
        put(at('strip', ('Bandlayout_%s_rev%s.dxf' if sv else 'Strip layout %s rev %s.dxf') % (no, rev)), dxf_strip(no, p['sw'] + (4 if rev == 'A' else 0), p['pitch'], p['st'], 40, 60), days(tdz, off))
    put(at('strip', ('Bandlayout_%s_revB.pdf' if sv else 'Strip layout %s rev B.pdf') % no),
        drawing_pdf('Bandlayout' if sv else 'Strip layout', no + '-BL', 'B', [('Bandbredd: %d mm' if sv else 'Strip width: %d mm') % p['sw'], ('Matning: %d mm' if sv else 'Pitch: %d mm') % p['pitch'],
                    ('Antal steg: %d' if sv else 'Stations: %d') % p['st'], ('Operationer: %s' if sv else 'Operations: %s') % p['ops'], ('Presskraft: %d kN' if sv else 'Press force: %d kN') % p['kn'],
                    'Material: %s %.1f mm' % (p['mat'], p['t']), ('Materialutnyttjande: 71 %' if sv else 'Material utilisation: 71 %')], 'strip'), days(tdz, 9))
    comps = ['Verktyg', 'Överdel', 'Underdel', 'Stämpelhållare', 'Dynplatta', 'Avstrykare', 'Styrpelare'] if sv else ['Die assembly', 'Upper shoe', 'Lower shoe', 'Punch holder', 'Die plate', 'Stripper']
    for i, cname in enumerate(comps):
        ext = 'SLDASM' if i == 0 else 'SLDPRT'
        put(at('cad', '%s_%s.%s' % (no, cname, ext)), native(no + cname, 2600 + 300 * i), days(tdz, 14 + i))
    put(at('cad', '%s_%s.step' % (no, 'Verktyg_komplett' if sv else 'Die_complete')), step('block.step', no + ' die assembly'), days(tdz, 22))
    for i, cname in enumerate(comps[1:5]):
        put(at('dwg', '%s-%02d %s rev A.pdf' % (no, i + 1, cname)), drawing_pdf(cname, '%s-%02d' % (no, i + 1), 'A', ['Verktygsstål: 1.2379, härdat 60 HRC' if sv else 'Tool steel: 1.2379, hardened 60 HRC', 'Verktyg %s' % no]), days(tdz, 24 + i))
    bom = [['Pos', 'Benämning', 'Antal', 'Material', 'Leverantör', 'Artikelnr'] if sv else ['Pos', 'Description', 'Qty', 'Material', 'Supplier', 'Article no'],
           [1, 'Överdel' if sv else 'Upper shoe', 1, 'S355', '', ''], [2, 'Underdel' if sv else 'Lower shoe', 1, 'S355', '', ''],
           [3, 'Stämpelhållare' if sv else 'Punch holder', 1, '1.2312', '', ''], [4, 'Dynplatta' if sv else 'Die plate', 1, '1.2379', '', ''],
           [5, 'Avstrykare' if sv else 'Stripper', 1, '1.2312', '', ''], [6, 'Hålstämpel Ø5' if sv else 'Piercing punch dia 5', 4, 'HSS', 'Normteknik Demo', 'ST-0500-71'],
           [7, 'Dynbussning Ø5' if sv else 'Die button dia 5', 4, 'HSS', 'Normteknik Demo', 'DB-0500-20'], [8, 'Pilotstift Ø6' if sv else 'Pilot dia 6', 2, 'HSS', 'Normteknik Demo', 'PS-0600-60'],
           [9, 'Styrpelare Ø32' if sv else 'Guide pillar dia 32', 4, '', 'Normteknik Demo', 'SP-3200-180'], [10, 'Gasfjäder 750 daN' if sv else 'Gas spring 750 daN', 6, '', 'Fjäderdemo', 'GF-750-25'],
           [11, 'Bockstål' if sv else 'Forming steel', 2, '1.2379 PVD', '', ''], [12, 'Lyftare' if sv else 'Lifter', 6, '', 'Normteknik Demo', 'LY-1200'],
           [13, ('Typskylt %s' if sv else 'Name plate %s') % no, 1, '', '', '']]
    put(at('design', ('Stycklista_%s.xlsx' if sv else 'BOM %s.xlsx') % no), xlsx([('Stycklista' if sv else 'BOM', bom)]), days(tdz, 26))
    put(at('design', ('Konstruktionsgenomgång %s.docx' if sv else 'Design review %s.docx') % no),
        docx('Konstruktionsgenomgång' if sv else 'Design review', ['Verktyg %s, %s för %s.' % (no, p['typ'], p['cust']), ('Konstruktör: %s' if sv else 'Designer: %s') % p['designer'], 'Deltagare: %s, verktygsmakare, kundens beredare.' % p['designer'],
             'Bandlayout rev B godkänd. Klippspalt vald efter materialets hållfasthet. Slitdelar är standardkomponenter.' if sv else 'Strip layout rev B approved. Cutting clearance chosen for the material strength.']), days(tdz, 27))
    if not reached('build'):
        return
    tb = days(t0, 75)
    for i in range(3):
        put(at('make', '%s_%s_OP%d0.nc' % (no, 'Dynplatta' if sv else 'Die_plate', i + 1)), '%%\nO%04d (%s DYNPLATTA OP%d0)\nG21 G90\nT1 M6\nG0 X0 Y0\nG1 Z-5 F300\nM30\n%%\n' % (1000 + i, no, i + 1), days(tb, i))
    put(at('make', ('Operationsplan_%s.xlsx' if sv else 'Routing %s.xlsx') % no), xlsx([('Plan', [['Detalj', 'Operation', 'Maskin', 'Timmar'], ['Dynplatta ' + no, 'Fräsning', 'CNC 3', 10 + p['st']], ['Dynplatta ' + no, 'Trådgnist', 'EDM 1', 14 + 2 * p['st']],
                                                                                              ['Stämpelhållare', 'Fräsning', 'CNC 2', 9], ['Montering', 'Montering', 'Bänk', 40]])]), tb)
    if not reached('tryout'):
        return
    tt = days(t0, 100)
    iss = ISSUES.get(no, [])
    for loop in range(1, p['loops'] + 1):
        rows = [['Nr', 'Avvikelse', 'Steg', 'Orsak', 'Åtgärd', 'Status'] if sv else ['No', 'Issue', 'Station', 'Cause', 'Action', 'Status']]
        k = 1
        for (lp, issue, stn, cause, action, status) in iss:
            if lp == loop:
                rows.append([k, issue, stn, cause, action, status]); k += 1
        when = days(tt, (loop - 1) * 12)
        put(at('tryout', ('Provningsprotokoll_%s_T%d.docx' if sv else 'Tryout report %s T%d.docx') % (no, loop)),
            docx(('Provningsprotokoll T%d' if sv else 'Tryout report T%d') % loop, [('Verktyg %s. Provning %d, datum %s.' if sv else 'Tool %s. Tryout %d, date %s.') % (no, loop, when.date().isoformat()),
                 'Press: %s' % ('P2 Excenter 250 t' if p['kn'] < 1200 else 'P3 Excenter 400 t'), 'Material %s %.1f mm.' % (p['mat'], p['t'])], rows), when)
        put(at('tryout', ('Mätprotokoll_%s_T%d.xlsx' if sv else 'Measurement report %s T%d.xlsx') % (no, loop)),
            xlsx([('Mätning %s T%d' % (no, loop), [['Mått', 'Nominellt', 'Tol +', 'Tol -', 'Uppmätt', 'OK'], ['Längd', 120.0, 0.2, 0.2, 120.0 + 0.02 * loop + 0.001 * int(no[-2:]), 'Ja'], ['Vinkel', 90.0, 0.5, 0.5, 90.0 + (1.4 if loop < p['loops'] else 0.2), 'Nej' if loop < p['loops'] else 'Ja'],
                              ['Hål Ø5', 5.0, 0.1, 0.0, 5.04, 'Ja']])]), days(when, 1))
        put(at('tryout', 'IMG_%04d.jpg' % (2300 + int(no[-2:]) * 3 + loop)), photo('%s provning T%d' % (no, loop), no + str(loop)), when)
    if not reached('approved'):
        return
    ta = days(tt, p['loops'] * 12 + 6)
    put(at('deliver', ('Godkännande_%s.pdf' if sv else 'Approval %s.pdf') % no), pdf('Verktygsgodkännande' if sv else 'Tool approval', [('Verktyg %s godkänt av kund %s.' if sv else 'Tool %s approved by customer %s.') % (no, p['cust']),
        ('Datum: %s' if sv else 'Date: %s') % ta.date().isoformat(), ('Utfallsprov godkänt, PPAP nivå 3.' if sv else 'Initial sample approved, PPAP level 3.')]), ta)
    put(at('deliver', ('Ställkort_%s.pdf' if sv else 'Setup sheet %s.pdf') % no), pdf('Ställkort' if sv else 'Setup sheet', [('Verktyg %s' % no), ('Press: P2 Excenter 250 t' if p['kn'] < 1200 else 'Press: P3 Excenter 400 t'), ('Slutenhöjd: 412 mm' if sv else 'Shut height: 412 mm'),
        ('Matning: %d mm' if sv else 'Pitch: %d mm') % p['pitch'], ('Slagtal: 45 slag/min' if sv else 'Stroke rate: 45 strokes/min'), ('Smörjning: stansolja' if sv else 'Lubrication: stamping oil')]), ta)
    if no in ACTUAL:
        hd, hm, ht, mt = ACTUAL[no]
        put(at('quote', ('Efterkalkyl_%s.xlsx' if sv else 'Post calculation %s.xlsx') % no), xlsx([('Efterkalkyl' if sv else 'Post calculation', calc_rows(hd, hm, ht, mt))]), days(ta, 20))
    if not reached('production'):
        return
    log = [['Datum', 'Slagräknare', 'Typ', 'Komponent', 'Orsak', 'Åtgärd', 'Stopptid (h)', 'Kostnad']]
    last = ta
    for (off, strokes, typ, comp, cause, action, down, cost) in MAINT.get(no, []):
        last = days(ta, off)
        log.append([last.date().isoformat(), strokes, typ, comp, cause, action, down, cost])
    put(at('maint', 'Underhållslogg_%s.xlsx' % no), xlsx([('Logg', log)]), last)
    if no == 'V-2305':
        put(at('maint', 'Ändringsbegäran ECR-031 %s.docx' % no), docx('Ändringsbegäran ECR-031', ['Verktyg V-2305. Kunden ändrar hålbild, artikel BA-5512 rev B.', 'Hål Ø5 flyttas 3 mm. Ny dynplatta och nya stämplar krävs.', 'Kostnad: 38 000 SEK. Ledtid 3 veckor.']), days(ta, 240))
        put(at('rfq', 'BA-5512_U_channel_revB.step'), step('u_channel.step', 'BA-5512 U channel rev B'), days(ta, 236))


def loose():
    # quotations that never became orders, kept as loose files
    lost = [('Q24-031', 'Hållare', 'Delta Appliance AB', 'DA-4410', 'l_bracket.step', 'DC01', 2.0, 372000, d(2024, 2, 12), True, 6, 114, 64, (110, 330, 40)),
            ('Q24-044', 'Stag', 'Epsilon Furniture AB', 'EF-2290', 'z_bracket.step', 'S355MC', 1.5, 334000, d(2024, 10, 7), False, 5, 132, 54, (100, 300, 36)),
            ('Q24-052', 'Fäste', 'Beta Automotive AB', 'BA-6177', 'u-channel.step', 'DP980', 2.0, 688000, d(2024, 11, 4), True, 9, 138, 52, (200, 640, 75))]
    for (qn, name, cust, pno, sample, mat, t, price, when, is_lost, st, sw, pitch, (hd, hm, ht)) in lost:
        base = 'Offerter 2024/' + ('Förlorade/' if is_lost else '')
        put(base + 'Offert_%s_%s_%s.pdf' % (qn, cust.split()[0], name), pdf('Offert', ['Offertnummer: %s' % qn, 'Datum: %s' % when.date().isoformat(), 'Kund: %s' % cust, '', 'Verktyg: Följdverktyg för %s %s' % (pno, name),
            'Material: %s, %.1f mm' % (mat, t), 'Antal steg: %d' % st, 'Bandbredd %d mm, matning %d mm' % (sw, pitch), '', 'Pris: %s SEK exkl. moms' % format(price, ',').replace(',', ' '), 'Leveranstid: 16 veckor efter order']), when)
        put(base + '%s_%s.step' % (qn, pno), step(sample, '%s %s' % (pno, name)), days(when, -3))
        put(base + 'Kalkyl %s.xlsx' % qn, xlsx([('Kalkyl', [['Aktivitet', 'Timmar', 'Timkostnad', 'Kostnad'], ['Konstruktion', hd, RATE, hd * RATE], ['Tillverkning', hm, RATE, hm * RATE], ['Provning', ht, RATE, ht * RATE],
                                                           ['Material och komponenter', '', '', int(price * 0.10)], ['Summa', hd + hm + ht, '', (hd + hm + ht) * RATE + int(price * 0.10)]])]), when)
        if is_lost:
            put(base + 'SV Offert %s.eml' % qn, eml('inkop@%s.example' % cust.split()[0].lower(), 'offert@demoverktyg.example', 'SV: Offert %s' % qn, days(when, 20),
                                                 'Hej,\n\nTack för offerten %s. Vi har tyvärr valt en annan leverantör den här gången, priset var avgörande.\n\nMvh Inköp' % qn), days(when, 20))
    # old projects, kept the way old projects are kept
    o = 'Gamla projekt/verktyg 1187 konsol/'
    t0 = d(2019, 5, 6)
    put(o + '1187 konsol.step', step('l_bracket.step', '1187 konsol'), t0)
    put(o + '1187 ritning.pdf', drawing_pdf('Konsol', '1187-01', 'A', ['Material: DC01', 'Plåttjocklek: 2.0 mm']), t0)
    put(o + '1187 ritning final.pdf', drawing_pdf('Konsol', '1187-01', 'B', ['Material: DC01', 'Plåttjocklek: 2.0 mm']), days(t0, 30))
    put(o + '1187 ritning final_ny.pdf', drawing_pdf('Konsol', '1187-01', 'C', ['Material: DC01', 'Plåttjocklek: 2.0 mm']), days(t0, 44))
    put(o + 'Kopia av stycklista.xlsx', xlsx([('Blad1', [['Pos', 'Benämning', 'Antal', 'Material'], [1, 'Överdel', 1, 'S355'], [2, 'Dynplatta', 1, '1.2379'], [3, 'Hålstämpel Ø6', 2, 'HSS']])]), days(t0, 50))
    put(o + 'stycklista.xlsx', xlsx([('Blad1', [['Pos', 'Benämning', 'Antal', 'Material'], [1, 'Överdel', 1, 'S355'], [2, 'Dynplatta', 1, '1.2379'], [3, 'Hålstämpel Ø6', 2, 'HSS']])]), days(t0, 50))
    put(o + 'offert 1187.pdf', pdf('Offert', ['Offertnummer: 19-077', 'Kund: Alfa Outdoor AB', 'Verktyg: Följdverktyg för konsol', 'Verktygsnummer: 1187', 'Material: DC01, 2.0 mm', 'Antal steg: 5', 'Pris: 245 000 SEK exkl. moms']), days(t0, -12))
    put(o + 'IMG_0231.jpg', photo('1187 i pressen', '1187a'), days(t0, 120))
    put(o + 'IMG_0232.jpg', photo('1187 band', '1187b'), days(t0, 120))
    put(o + 'anteckningar provning.txt', 'Provning 1187\n- grad på avklipp, slipat dynan\n- återfjädring 1 grad, överbockat\n- godkänt av kund efter andra provningen\n', days(t0, 121))
    put(o + '~$offert 1187.docx', b'\x00' * 162, days(t0, -12))
    put(o + 'Thumbs.db', native('thumbs', 4000), days(t0, 121))
    o = 'Gamla projekt/1203 Lock/'
    t0 = d(2020, 2, 3)
    put(o + 'lock_1203.step', step('drawn_cup.step', 'lock 1203'), t0)
    put(o + 'Lock ritning.pdf', drawing_pdf('Lock', '1203-01', 'A', ['Material: DC04', 'Plåttjocklek: 1.0 mm'], 'cup'), t0)
    put(o + 'Offert lock 1203.pdf', pdf('Offert', ['Offertnummer: 20-014', 'Kund: Delta Appliance AB', 'Verktyg: Dragverktyg för lock', 'Verktygsnummer: 1203', 'Material: DC04, 1.0 mm', 'Pris: 310 000 SEK exkl. moms']), days(t0, 8))
    put(o + 'provning/Provning 1.docx', docx('Provningsprotokoll T1', ['Verktyg 1203. Veck i flänsen vid första dragningen. Tillhållartryck ökat.'],
                                              [['Nr', 'Avvikelse', 'Steg', 'Orsak', 'Åtgärd', 'Status'], [1, 'Veck i flänsen', 1, 'För lågt tillhållartryck', 'Tillhållartryck ökat 20 %', 'Åtgärdad']]), days(t0, 110))
    put(o + 'provning/bild1.jpg', photo('1203 veck', '1203a'), days(t0, 110))
    # things every shared drive has
    m = 'Diverse/'
    put(m + 'Presslista.xlsx', xlsx([('Pressar', [['Press', 'Presskraft (kN)', 'Bordslängd', 'Bordsbredd', 'Slutenhöjd max', 'Slaglängd', 'Slagtal'], ['P1 Excenter 100 t', 1000, 1100, 700, 360, 100, 80],
                                                 ['P2 Excenter 250 t', 2500, 1800, 1000, 450, 160, 60], ['P3 Excenter 400 t', 4000, 2500, 1300, 550, 200, 50], ['P4 Hydraul 315 t', 3150, 1500, 1200, 800, 500, 20]])]), d(2022, 3, 1))
    put(m + 'Materialcertifikat/Cert DP600 coil 88213.pdf', pdf('Inspection certificate 3.1', ['Material: DP600 (CR330Y590T-DP)', 'Coil: 88213', 'Thickness: 1.50 mm', 'Rp0.2: 388 MPa', 'Rm: 627 MPa', 'A80: 22 %']), d(2023, 5, 2))
    put(m + 'Materialcertifikat/Cert S355MC coil 77120.pdf', pdf('Inspection certificate 3.1', ['Material: S355MC', 'Coil: 77120', 'Thickness: 2.00 mm', 'ReH: 392 MPa', 'Rm: 471 MPa', 'A80: 27 %']), d(2023, 2, 20))
    put(m + 'Mallar/Mall provningsprotokoll.docx', docx('Provningsprotokoll', ['Mall. Fyll i verktygsnummer, datum, press och material.'], [['Nr', 'Avvikelse', 'Steg', 'Orsak', 'Åtgärd', 'Status'], ['', '', '', '', '', '']]), d(2021, 1, 11))
    put(m + 'Mallar/Mall offert.docx', docx('Offert', ['Mall för offert. Offertnummer, kund, verktyg, pris, leveranstid.']), d(2021, 1, 11))
    put(m + 'Erfarenheter/Lärdomar höghållfast stål.docx', docx('Lärdomar höghållfast stål', [
        'Återfjädring i DP600 och DP780 är 3 till 6 grader vid 90 graders bockning. Planera kalibrering med kil redan i bandlayouten.',
        'Minsta bockradie för DP600 är 2 gånger plåttjockleken tvärs valsriktningen. Mindre radie ger sprickor.',
        'Klippspalt 10 till 12 % per sida för DP-stål. Mindre spalt ger kort livslängd på stämplar.',
        'Belagda bockstål (PVD) krävs för att undvika påkletning.']), d(2023, 11, 20))
    put(m + 'Erfarenheter/Lessons learned deep drawing.docx', docx('Lessons learned deep drawing', [
        'Limit the first draw ratio to 1.8 for DC04 and add a redraw instead of pushing the first draw.',
        'Wrinkles in the flange are solved with blank holder force first and draw beads second.',
        'Pierce holes after drawing when the hole position has a tight tolerance.']), d(2024, 3, 18))


def build(folder=None):
    for p in P:
        project(p)
    loose()
    out = os.path.join(ROOT, 'web', 'public', 'demo')
    os.makedirs(out, exist_ok=True)
    zpath = os.path.join(out, 'demo-company.zip')
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path in sorted(files):
            data, when = files[path]
            zi = zipfile.ZipInfo('Demo Verktyg AB/' + path, date_time=when.timetuple()[:6])
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.flag_bits |= 0x800
            z.writestr(zi, data)
    if folder:
        for path, (data, when) in files.items():
            full = os.path.join(folder, 'Demo Verktyg AB', path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'wb') as f:
                f.write(data)
            ts = when.timestamp()
            os.utime(full, (ts, ts))
    total = sum(len(v[0]) for v in files.values())
    print('%d files, %.1f MB, zip %.2f MB -> %s' % (len(files), total / 1e6, os.path.getsize(zpath) / 1e6, zpath))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--folder')
    a = ap.parse_args()
    build(a.folder)
