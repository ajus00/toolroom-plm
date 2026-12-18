#!/usr/bin/env python3
"""Assembles the folder that is published at ajumenon.com/toolroom-plm/.

    cd web && npm run build && cd ..
    python3 tools/build_site.py [target folder]     # default: dist/site

Result: index.html (project page), app/ (the built web app), img/, fonts/, favicon.svg, project.json,
and card.jpg (the picture for the project card on the website). Needs Pillow.
"""
import os, shutil, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'dist', 'site')
WEB = os.path.join(ROOT, 'web')
SHOTS = {'tool': '04-tool-overview', 'search': '07-search', 'similar': '05-tool-similar', 'why': '06-file-step'}
FONTS = [
    '@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2',
    '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2',
    '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2',
    '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2',
    '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
    '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2',
]

if not os.path.isfile(os.path.join(WEB, 'dist', 'index.html')):
    sys.exit('Build the web app first: cd web && npm run build')
if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, 'img'))
os.makedirs(os.path.join(OUT, 'fonts'))
shutil.copy(os.path.join(ROOT, 'site', 'index.html'), OUT)
shutil.copy(os.path.join(WEB, 'public', 'favicon.svg'), OUT)
shutil.copy(os.path.join(ROOT, 'project.json'), OUT)
shutil.copytree(os.path.join(WEB, 'dist'), os.path.join(OUT, 'app'))
for f in FONTS:
    shutil.copy(os.path.join(WEB, 'node_modules', f), os.path.join(OUT, 'fonts'))
for name, shot in SHOTS.items():
    Image.open(os.path.join(ROOT, 'docs', 'img', shot + '.png')).convert('RGB').save(os.path.join(OUT, 'img', name + '.webp'), 'WEBP', quality=82, method=4)
Image.open(os.path.join(ROOT, 'docs', 'img', '04-tool-overview.png')).convert('RGB').resize((1200, 750), Image.LANCZOS).save(os.path.join(OUT, 'card.jpg'), 'JPEG', quality=84, progressive=True)
size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs)
print(f'{OUT}: {size / 1e6:.1f} MB')
