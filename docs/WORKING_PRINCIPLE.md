# Toolroom PLM: working principle

Version 1.0.0 · Aju Sukumaran Menon, Jönköping University

This document explains what the program does and why each part works the way it does. It is written for three readers: the tool designer who wants to know whether the numbers can be trusted, the owner who decides whether to use it, and the researcher or developer who wants to extend it. The sources behind each design decision are listed in [RESEARCH.md](RESEARCH.md). A course with exercises is in [TEACHING.md](TEACHING.md).

## Contents

1. [The idea in one page](#1-the-idea-in-one-page)
2. [The tool is the product](#2-the-tool-is-the-product)
3. [The data model](#3-the-data-model)
4. [The scan: from folders to records](#4-the-scan-from-folders-to-records)
5. [Classification with evidence](#5-classification-with-evidence)
6. [Provenance: where every value comes from](#6-provenance-where-every-value-comes-from)
7. [Search](#7-search)
8. [Similarity and estimates](#8-similarity-and-estimates)
9. [The three scores](#9-the-three-scores)
10. [Lessons, checklists and housekeeping](#10-lessons-checklists-and-housekeeping)
11. [The engineering tools inside](#11-the-engineering-tools-inside)
12. [Other industries: profiles](#12-other-industries-profiles)
13. [Architecture, privacy and backup](#13-architecture-privacy-and-backup)
14. [What has been verified, and the limits](#14-what-has-been-verified-and-the-limits)

---

## 1. The idea in one page

A small tool shop keeps its knowledge in two places: a shared drive full of project folders, and the heads of a few experienced designers. Both are hard to search. Studies of Swedish stamping tool makers describe exactly this: no PDM system in any of six companies, information about earlier projects "only available in the minds of the designers involved", and reuse that depends on "the particular tool designer's ability to recall and find the information" (Jonsson, Stolt and Elgh 2020, 2021).

A classical PLM project asks such a company to buy a system, define a structure and then move its data into it by hand. Most never start. Toolroom PLM turns the order around:

1. **Read what is there.** The program is pointed at the existing folders. It finds the tool projects, reads the documents and models, and builds a record for every tool. It never changes the folders.
2. **Show the reasons.** Every classification lists the evidence for it. Every value in a record points at the file it was read from. Every score opens into the rules that produced it.
3. **Make earlier tools findable.** One search covers tools, parts, files and lessons, in three languages, by part, feature, function and problem. Similar tools are listed with how well they performed.
4. **Stay local.** The program runs in the browser or as one file on a computer. No server, no account, no upload.

The picture below shows the flow.

```mermaid
flowchart LR
  A[Company folders<br>any structure] --> B[Scan<br>list, find projects, read]
  B --> C[Classify<br>with evidence]
  C --> D[Records<br>tool, part, files, lessons]
  D --> E[Search<br>part, feature, function, problem]
  D --> F[Similar tools<br>and estimates]
  D --> G[Scores<br>difficulty, performance, completeness]
  C --> H[Review queue]
  H -->|correction becomes a rule| C
```

## 2. The tool is the product

Most PLM systems are built for the company that sells the sheet metal part. For that company the tool is equipment. For the tool maker it is the other way round: the customer's part is the *requirement*, and the product that is quoted, designed, built, tried out, delivered and maintained is the die.

So the record at the centre is the tool. It has its own lifecycle with nine phases:

| Phase | Meaning |
|---|---|
| Inquiry | A request for quotation has arrived; nothing is promised yet |
| Quoted | A quotation has been sent and waits for the customer |
| Design | The order is won; concept and detail design are under way |
| Manufacture | Components are machined, bought and assembled |
| Tryout | Test loops, measurements and corrections |
| Approved | Accepted by the customer and handed over |
| In production | Running; maintenance and changes are logged |
| Retired | Scrapped, stored or replaced |
| Quote lost | Quoted but not ordered. Kept, because the estimate is still knowledge |

The last phase matters more than it looks. With hit rates that "can be as low as 2-5 %" in a quotation chain (Jonsson, Stolt and Elgh 2020), most of the estimating work a shop does is for tools it never builds. Those estimates are still data about what a similar job would cost.

## 3. The data model

```mermaid
erDiagram
  TOOL ||--o{ FILE : has
  TOOL }o--|| PART : makes
  TOOL ||--o{ STATION : "station plan"
  TOOL ||--o{ BOM_LINE : "bill of materials"
  TOOL ||--o{ QUOTATION : quoted
  TOOL ||--o{ TRYOUT_LOOP : tested
  TRYOUT_LOOP ||--o{ ISSUE : found
  TOOL ||--o{ CHANGE : changed
  TOOL ||--o{ MAINTENANCE : maintained
  TOOL ||--o{ LESSON : teaches
  SOURCE ||--o{ FILE : contains
```

| Record | Holds |
|---|---|
| **Tool** | number, name, customer, programme, type (progressive, transfer, line, compound, blanking, draw, bending, fine blanking, prototype, fixture), phase, the operations it performs, 32 attributes in six groups (part, strip, press, tool, commercial, project), stroke counter |
| **Part** | the customer's part number, name, material, thickness, flat size, features measured in the model |
| **File** | path, size, date, physical kind (3D model, drawing, PDF, spreadsheet and so on), document type, confidence, evidence, revision, whether it is the latest revision, duplicate marker, extracted facts, preview picture |
| **Station** | number, operation, description, force |
| **Bill of materials line** | position, description, quantity, material, supplier, article number, wear part or not |
| **Quotation** | number, date, price, hours for design, manufacture and tryout, outcome (open, won, lost), reason, actual cost and hours |
| **Tryout loop** | loop number, date, press, and the issues found: problem, station, cause, action, solved or not |
| **Change** | what, why, origin (customer, internal, tryout, production), cost |
| **Maintenance event** | date, type (regrind, preventive, repair, breakdown), strokes at the time, component, downtime |
| **Lesson** | title, text, problem, operation, material, the tool it came from |
| **Source** | a folder that was scanned, with its skip list |

Two rules hold everywhere:

- A list row that came from a file is tied to that file. If the file changes, the row is rebuilt. A row typed by a person has no file and stays.
- A value typed by a person is never overwritten by a scan.

## 4. The scan: from folders to records

The scan runs in eight steps. It only reads.

| Step | What happens |
|---|---|
| 1 List | Every file with size and date. Temporary files (`~$...`, `Thumbs.db`, `.tmp`, `.bak`) and system folders are skipped |
| 2 Compare | A file already known with the same size and date is not read again, so a rescan of a large drive takes seconds |
| 3 Structure | Which folders are tool projects, which name a customer, and which only organise |
| 4 Read | Text, tables, geometry and a preview picture per file |
| 5 Classify | What each file is, with the evidence kept |
| 6 Relate | Identical copies by content; revision chains by name |
| 7 Build | One tool record per project and one part record per customer part, filled from the files |
| 8 Review | What the scan was unsure about is queued for a person instead of guessed |

### 4.1 Finding the projects

Tool shops do not agree on one folder layout, and inside one company the layout changes over the years. The scan therefore assumes nothing about depth. It looks at what a folder contains:

- A folder is a **project** when at least two of its sub-folders are named like document types ("CAD", "Offert", "Provning", "Tryout"), or when its name carries a number and it holds mixed material.
- Folders above a project that are not generic words ("Projects", "2023", "Archive", "Gamla projekt") name the **customer**.
- Files that lie in no project but share a number in their names ("Offert_Q24-044...", "Kalkyl Q24-044.xlsx", "Q24-044_EF-2290.step") are grouped into one project.

The demo company shows three conventions side by side, and the scan finds all thirteen tools:

```
Projekt/2023/V-2305 U-profil Beta/01 Förfrågan ... 08 Underhåll    numbered Swedish sub-folders
Projekt/2024/24-112 Mounting plate Gamma/Design, Manufacturing ...  English sub-folders, other numbering
Gamla projekt/verktyg 1187 konsol/                                  everything in one folder
Offerter 2024/Offert_Q24-044_Epsilon_Stag.pdf                       loose files that share a number
```

The result is a proposal. Any folder can be turned into a project or dissolved by hand, and the choice is remembered for later scans.

### 4.2 Reading the files

| Kind | What is read |
|---|---|
| PDF | Text of every page (with pdf.js), a picture of page 1 |
| Word, PowerPoint (`.docx`, `.pptx`, `.odt`) | Text and tables |
| Excel (`.xlsx`, `.xlsm`, `.csv`, `.ods`) | Cells and the shape of the tables: a sheet with Pos / Qty / Description columns is a bill of materials, one with Loop / Problem / Action columns is a tryout log, and so on |
| E-mail (`.eml`, `.msg`) | Sender, date, subject, text |
| STEP | Solid bodies, bounding box, and for a sheet metal part: thickness, bends, holes, smallest hole, drawn walls, the flat pattern, a design-for-manufacture score, a proposal for stations, strip and press force. Done by the engine of the Sheet Metal Feasibility Checker. A shaded picture is drawn for the preview |
| DXF | Layers, texts, dimensions, extents; strip width, pitch and station count when the drawing states them |
| NC programs and text files | The head of the file |
| Images | A small preview |
| Native CAD, simulation files, archives, video | Name, folder, size and date only |

From the text, the scan picks facts with units and context: tool and quotation numbers, customer part numbers, material grades (22 sheet materials with their trade names, for example "Docol 800" for DP780), thickness, press force, prices and currencies, hours, dates, stroke counts.

### 4.3 Revisions, copies and missing files

- **Revision chains.** `Bandlayout_V-2305_revA.dxf` and `..._revB.dxf` are the same document in two revisions. The older one is marked superseded, ranks lower in search and is greyed in lists.
- **Informal names.** "final", "final_ny", "old", "kopia", "use this" are recorded as a finding, because such names hide which version is valid. Engineers report spending 29 % of their time working with outdated information (Tech-Clarity survey).
- **Identical copies** are found by a content checksum, within one tool.
- **Missing files.** A file that was there at the last scan and is gone now is kept as a record and marked missing.

## 5. Classification with evidence

The question for each file is: *what does it mean in the life of a tool?* The method is an additive evidence score, chosen over a trained model on purpose. A small company has no labelled data to train a model on, and an engineer must be able to see why a file landed where it did.

Every signal adds a weight to one document type and is kept as evidence:

| Signal | Example |
|---|---|
| Extension | `.msg` is correspondence, `.nc` is an NC program |
| File name | "Offert_2041.pdf" names a quotation |
| Folders | A file inside "06 Provning" belongs to tryout. Nearer folders weigh more |
| Content | "Offertnummer", "strip width", "stroke counter" in the text; the first line of a document often names its type |
| Table shape | A sheet with Pos / Benämning / Antal / Material columns is a bill of materials |
| Geometry | A solid of constant thickness is a sheet metal part; a model with many bodies is a tool assembly |
| Learned | Corrections made earlier by the user |

The document type with the highest sum wins. A sum under 0.95 means "not classified". Confidence combines how strong the winner is with how far it is ahead of the runner-up:

```
confidence = (1 − e^(−s₁ / 3)) · (0.5 + 0.5 · (s₁ − s₂) / s₁)
```

where s₁ is the score of the winner and s₂ of the runner-up. From 0.60 it is shown as high, from 0.35 as medium. Below 0.35 the file goes to the review queue.

A real example from the demo company, as the program shows it:

```
Offert_V-2305_Beta.pdf  →  Quotation, confidence 90 %
  +4.0   name      name contains "offert"
  +3.2   folder    folder "02 Offert"
  +3.2   content   text contains "offertnummer"
  +1.8   content   heading contains "offert"
  Also considered: Tool drawing (heading contains "följdverktyg")
```

There are 33 document types in the sheet metal tooling profile, each with keywords in English, Swedish and German.

**Learning from corrections.** In the review queue or in any file's side panel, the type can be set by hand. The program then asks whether to remember it: only this file, every file in folders with this name, every file with this extension, or every file whose name contains a given word. The rule is applied at once and in every later scan, and it is listed under Folders so that it can be removed.

## 6. Provenance: where every value comes from

A record that fills itself is only useful if it can be checked. Each value in a tool record therefore carries a small coloured dot:

| Dot | Meaning |
|---|---|
| Blue | Read from a file. Hover or click to see which one |
| Brass | Computed from geometry by an engine (for example thickness measured in the STEP model) |
| Green | Entered by a person. Never overwritten by a scan |

For tool V-2305 of the demo company the sources are, for example:

| Value | Source |
|---|---|
| Thickness 1.5 mm, 2 bends, 4 holes | measured in `BA-5512_U_channel_revB.step` |
| Material DP600 | `BA-5512 U-profil rev A.pdf` (the part drawing) |
| 8 stations, strip width 166 mm, pitch 104 mm | `Bandlayout_V-2305_revB.dxf` |
| Press force 980 kN | `Bandlayout_V-2305_revB.pdf` |
| Price 585 000 SEK | `Offert_V-2305_Beta.pdf` |
| Design 170 h, manufacture 560 h, tryout 60 h | `Kalkyl_V-2305.xlsx` |

When two documents disagree, the program says so. One of the housekeeping findings compares the thickness measured in the model with the thickness stated in the quotation, the drawing and the strip layout.

## 7. Search

One index covers tools, parts, files and lessons. It lives in memory and is rebuilt from the records, so it cannot disagree with them.

**Ranking.** BM25 (Robertson and Zaragoza 2009) over weighted fields: a hit in a tool number counts more than a hit deep inside a document. Superseded revisions and duplicates rank lower.

**Recall.** A word also finds:

- its translations and trade synonyms from 54 groups in English, Swedish and German ("springback", "återfjädring", "Rückfederung"; "burr", "grad", "Grat"),
- words that start with it,
- near spellings, when nothing else matches.

The result says which extra words were searched, so nothing happens behind the user's back.

**What can be searched.** The aspects follow what designers look for when they try to remember an earlier job:

| Aspect | Fields | Where the value comes from |
|---|---|---|
| Part | material, thickness, size, customer, part number | drawing, quotation, model |
| Feature | bends, holes, smallest hole, drawn shape | measured in the STEP model |
| Function | the operations the tool performs: 25 operations in the groups cutting, bending, drawing, forming, joining and auxiliary, named after DIN 8580 and its sub-standards | strip layout, station plan, text |
| Problem | 22 problems such as springback, burr, crack, wrinkling, galling, slug pulling, misfeed | tryout reports, maintenance logs, lessons |
| Situation | phase, tool type, press force, stations, year, performance, document type | records |

**Query language.**

| Query | Finds |
|---|---|
| `springback dp600` | both words, in any record; translations are searched too |
| `"blank holder"` | records with the exact phrase rank first |
| `type:tool mat:dp600 t:1..2` | tools in DP600 between 1 and 2 mm |
| `bends:>=2 stations:<8` | numeric comparison with `>`, `>=`, `<`, `<=`, `=` and `a..b` |
| `op:hem problem:crack` | by forming operation and by problem met |
| `cat:quote customer:alfa year:2024` | quotations for one customer in one year |
| `is:superseded` | old revisions; also `is:duplicate`, `is:missing`, `is:review`, `is:unassigned` |
| `bracket -beta` | a minus excludes a word or a filter |

**Facets.** Beside the result stand counts per customer, material, phase, operation, problem, document type and year, for the current result. Clicking one narrows the search without knowing the vocabulary (Yee et al. 2003).

## 8. Similarity and estimates

### 8.1 The measure

A tool is described by mixed data: numbers (thickness, bends, stations), categories (material, tool type) and sets (the operations), with gaps where a value is unknown. Gower's general coefficient of similarity (Gower 1971) was made for this. It compares each attribute on its own scale, skips the ones missing on either side, and averages with weights:

```
S(a, b) = Σ wₖ · sₖ(a, b) / Σ wₖ        over the attributes known for both

number     sₖ = 1 − |a − b| / range      (logarithmic scale for force, volume and price)
category   sₖ = 1 if equal, else 0       (material: 0.6 if the same family, e.g. two dual-phase grades)
set        sₖ = |A ∩ B| / |A ∪ B|        (Jaccard, for the operations)
```

Default weights in the sheet metal tooling profile:

| Weight | Attributes |
|---|---|
| 2 | sheet material, sheet thickness, operations |
| 1.5 | tensile strength, bends, drawn shape, stations, press force, tool type |
| 1 | part length, part width, holes, strip width, feed pitch |
| 0.5 | smallest hole, design-for-manufacture score, annual volume, tool length and width |

The weights can be changed under Settings. They are a starting point, not a result of fitting.

**Coverage** is shown beside every similarity: the share of the total weight that could be compared. A high score on two shared attributes is not the same as a high score on twelve.

### 8.2 The explanation

"83 % similar" can be opened. For the open quotation Q24-044 (a stay in 1.5 mm S355MC) the nearest tool in the demo is V-2312, and the program lists:

```
Q24-044 Stag  vs  V-2312 Z-konsol      83 % similar, 93 % of the weight compared
  Sheet thickness   100 %    1.5 mm  /  1.5 mm
  Operations        100 %    pierce, trim, cut-off, bend  /  the same
  Bends             100 %    2  /  2
  Stations          100 %    5  /  5
  Press force        91 %    154 kN  /  190 kN
  Tensile strength   80 %    480 MPa  /  330 MPa
  Part length        62 %    116 mm  /  58 mm
  Sheet material      0 %    S355MC  /  DC01
```

### 8.3 Estimates: case-based reasoning

The estimates follow the cycle of case-based reasoning (Aamodt and Plaza 1994): *retrieve* the most similar past cases, *reuse* their outcome, *revise* it with judgement, *retain* the new case. Estimating from similar earlier cases is one of the established families of cost estimation techniques (Niazi et al. 2006).

The estimate of a quantity is the similarity-weighted median of the five nearest tools that have a value for it. It is always shown with the lowest and highest value and with the tools themselves:

```
Q24-044 Stag, from the 5 nearest tools
  Price               372 000 SEK   (245 000 to 538 000)   V-2312, V-2301, V-2411, 1187, Q24-031
  Design hours            110 h     (85 to 160)
  Manufacturing hours     330 h     (300 to 520)
  Tryout loops              1       (1 to 4)
  Performance of these    100       (31 to 100)
```

The last line is there for a reason. Designers "only want to reuse information and knowledge from tools with good performance and low maintenance" (Jonsson, Stolt and Elgh 2021). A similar tool that needed four tryout loops is a warning, not a template.

The estimate is the base for a quotation, not the quotation. With few tools in the database it is rough, which is why the range and the cases are never hidden.

## 9. The three scores

The scores follow the three modules of the knowledge reuse framework in Menon, Stolt, Elgh and Jonsson (2026): difficulty, similarity and performance. Similarity is described above. Difficulty and performance are built from plain rules with points, shown line by line next to the number. The point values are defaults that encode shop-floor rules of thumb. They are not fitted to any company's data and should be read as a structured checklist, not as a measurement.

### 9.1 Difficulty of the part (0 to 100)

Points are added. Under 25 the part is easy, from 50 it is difficult.

| Rule | Points |
|---|---|
| Material strength Rm | over 400 MPa: 5 · over 500: 12 · over 700: 18 · over 1000: 24 |
| Sheet thickness | over 4 mm: 8 · over 6 mm: 14 · under 0.5 mm: 6 |
| Bends | 1: 3 · 2 to 4: 6 · 5 to 8: 10 · more: 14 |
| Drawn shape | 15 |
| Smallest hole against thickness | ratio under 1.5: 5 · under 1: 10 |
| Number of holes | over 8: 3 · over 20: 6 |
| Stations | 4 to 5: 3 · 6 to 8: 7 · 9 to 12: 12 · more: 18 |
| Press force | over 2000 kN: 4 · over 4000 kN: 8 |
| Design findings (feasibility score) | under 80: 6 · under 60: 12 |
| Special operations | cam 6, redrawing 5, ironing 5, in-die tapping 5, in-die joining 5, hemming 4, collar forming 4, embossing 3 |
| More than six different operations | 5 |
| Progressive or transfer die | 5 |
| Largest flat dimension over 600 mm | 6 |

Example: V-2415 (bracket with embossing, 1.2 mm DP780, 10 stations) scores 67, difficult: material strength 18, drawn shape 15, stations 12, design findings 6, variety of operations 5, progressive die 5, one bend 3, embossing 3.

### 9.2 Performance of the tool (0 to 100)

Starts at 100 and loses points. From 60 it is good, under 45 poor. There is no score before the first tryout, because there is nothing to judge yet.

| Rule | Points lost |
|---|---|
| Tryout loops beyond the first | 8 each, at most 32 |
| Issues not solved in the last loop | 4 each, at most 12 |
| Breakdowns in the maintenance log | 10 each, at most 30 |
| Repairs | 5 each, at most 20 |
| Unplanned downtime | half a point per hour, at most 15 |
| Changes that did not come from the customer | 3 each, at most 9 |
| Actual cost over the quoted price | half a point per per cent, at most 20 |
| Hours over the calculation | 0.4 points per per cent, at most 15 |
| Late milestone | half a point per day, at most 10 |

Example: V-2305 scores 31, poor: four tryout loops (−24), two breakdowns (−20), 32 hours of unplanned downtime (−15), two repairs (−10). The reason for weighting tryout loops heavily is the finding that projects run "from 1-6" test loops and that "an extra test loop can cost the entire profit margin of a project" (Jonsson, Stolt and Elgh 2020).

### 9.3 Completeness

For each phase the program knows which documents a tool should have by then: a part model or drawing at inquiry; a quotation and a cost calculation when quoted; an order, a strip layout, a tool model and a bill of materials in design; drawings or NC programs in manufacture; a tryout report and a measurement report in tryout; an approval when approved; a maintenance log in production. What is missing is listed with the reason it matters.

## 10. Lessons, checklists and housekeeping

**Lessons.** Companies want test feedback used not only to change the current tool but for "systematically formalizing and storing the knowledge to be used in coming tooling projects" (Jonsson, Stolt and Elgh 2020). The scan therefore turns every tryout issue that states a cause and an action, and every breakdown or repair that states a cause and an action, into a lesson, tagged with the problem, the operation and the material, and linked to the tool. In lessons-learned documents found in the folders, each paragraph becomes one lesson. People add their own. The Knowledge page shows which problems, operations and materials the lessons are about. In the demo company 27 lessons are collected, and springback is the most frequent problem.

**Checklists.** Four lists come with the sheet metal tooling profile: quotation review, design review, tryout loop, and hand-over with tool passport. Each item can carry a reason. Ticks are stored on the tool with the date and an optional note.

**Housekeeping.** The start page lists findings about the state of the archive itself:

- files the scan was unsure about,
- files named "final", "old", "copy" or similar,
- superseded revisions and identical copies,
- files that are no longer on disk,
- a tool whose model and documents disagree on thickness,
- a tool approved without a saved lesson,
- a tool whose regrind is due,
- a quotation that has been open for more than 60 days.

**Maintenance.** Each maintenance event records the stroke count. The regrind is due when the strokes since the last regrind exceed the planned interval, or the average interval so far if none is planned. Preventive die maintenance starts with recorded data (Ulrich 2013).

## 11. The engineering tools inside

| Tool | How it is used here |
|---|---|
| **Sheet Metal Feasibility Checker** | Its engine is built in and runs in a background worker on every STEP part model: thickness, bends, holes, drawn walls, flat pattern, design findings, station proposal, strip and press force. The values enter the tool record with a brass dot. The full checker opens from any part model |
| **Shear Cutting FEM Lab** | Its solver runs under Calculators for a quick finite element check of a punching operation: cutting force against the handbook value, edge zones, burr and punch life |
| **Feature recognition** | Opens from any part model for a face-by-face view |
| **Calculators** | Nine, each showing its formula and source: cutting force and clearance, bending force, flat length (DIN 6935), springback, deep drawing, press selection, strip utilisation, regrind plan, tool cost per part |

The new-inquiry assistant combines them. A STEP file dropped on the page is measured by the checker engine; the features become a temporary record; the similar tools, the estimates, the difficulty score, the presses that fit and the lessons for this material and these operations are shown on one page; and one click creates the tool record in phase Inquiry.

## 12. Other industries: profiles

Everything that is specific to sheet metal tooling lives in one **profile**: the names for "tool" and "part", the phases, the 33 document types with their keywords, tool types, operations, problems, materials, attributes with their similarity weights, checklists, generic folder names and synonyms.

Three profiles are included:

| Profile | The product is | Notes |
|---|---|---|
| Sheet metal tooling | a tool (die) | full vocabulary, engines and checklists |
| Injection moulds | a mould | 31 document types, own problems and attributes |
| General products | a product | for machine builders and contract manufacturers |

Scan, search, similarity, provenance and review work the same in every profile. A new industry is a new profile file, not a new program.

## 13. Architecture, privacy and backup

```mermaid
flowchart TB
  subgraph Browser["Web app (browser or desktop window)"]
    UI[Screens] --> Core[Core: scan, classify, search, similarity, scores]
    Core --> W1[Worker: STEP engine]
    Core --> W2[Worker: FEM solver]
    Core --> KV[Key-value store]
  end
  KV -->|online version| IDB[(IndexedDB in the browser)]
  KV -->|desktop program| API[Local program on 127.0.0.1]
  API --> DBF[(toolroom.db on disk)]
  API --> FS[Your folders, read only]
```

- **One code base.** The app is static files. In the online version the browser reads the folder the user picks and keeps the database in its own storage (IndexedDB). In the desktop program the same app talks to a small local program that lists and reads folders and keeps one database file.
- **Local first.** The app makes no network request with your data. There is no account and no telemetry. The desktop program listens on `127.0.0.1` only and refuses requests from other origins. This follows the argument for local-first software (Kleppmann et al. 2019), and it removes the two barriers that keep small companies from PDM: cost and missing IT staff (Waldenmeyer and Hartman 2013).
- **Read only.** The scan never writes, moves or renames anything in the scanned folders.
- **Backup.** One zip file of plain JSON. It opens in the online version and in the desktop program, so data can move between the two.
- **Portable.** If the database file lies beside the program, the program uses it. A company can keep program and data together on a shared drive or a USB stick.

## 14. What has been verified, and the limits

**Tests.**

| Test | Result |
|---|---|
| 44 unit and integration tests: the scan of the demo company (303 files, 13 tools in three folder conventions and among loose files, nothing left for review), record content against the documents, search, similarity, scores, rescan after changes, corrections, backup and restore | all pass |
| 48 browser checks on every screen: previews of PDF, STEP, DXF and Excel, search, the inquiry assistant, a FEM run, reload, phone width | all pass, no console errors |
| 37 browser checks that the expected results printed in the course are what the program shows | all pass |
| 15 checks of the desktop program on Linux: folder scan from disk, database file, restart, and refusal of foreign origins, cross-site requests and path traversal | all pass |
| Windows program | builds; not yet run on a Windows machine |

**The engines** are tested in their own projects. The cutting force of the FEM solver is shown beside the handbook value in every run so that a deviation is visible.

**Limits.**

- The demo company is invented. The program has not yet been evaluated on a real company archive. The first scan of a real drive will send more files to the review queue than the demo does; that is what the queue and the learned rules are for.
- Native CAD files are indexed by name, folder and date only. Geometry comes from STEP and DXF.
- Scanned paper without a text layer is indexed by name and folder. There is no OCR.
- Difficulty and performance are rules with default points, not fitted models. The framework paper (Menon et al. 2026) uses trained models on a synthetic data set; a company that wants fitted models needs its own history first, and this program is a way to collect it.
- Similarity weights are defaults.
- One user at a time. No access rights, no approval workflow, no CAD integration. The program does not replace an ERP system.
