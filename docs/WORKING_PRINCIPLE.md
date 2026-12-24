# Toolroom PLM: working principle

Version 1.1.0 · Aju Sukumaran Menon, Jönköping University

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
  TOOL ||--o{ STEP_OF_THE_PLAN : "planned and happened"
  TOOL ||--o{ LESSON : teaches
  SOURCE ||--o{ FILE : contains
```

| Record | Holds |
|---|---|
| **Tool** | number, name, customer, programme, type (progressive, transfer, line, compound, blanking, draw, bending, fine blanking, prototype, fixture), phase, the operations it performs, 35 attributes in six groups (part, strip, press, tool, commercial, project), stroke counter |
| **Part** | the customer's part number, name, material, thickness, flat size, features measured in the model |
| **File** | path, size, date, physical kind (3D model, drawing, PDF, spreadsheet and so on), document type, confidence, evidence, revision, whether it is the latest revision, duplicate marker, extracted facts, preview picture |
| **Station** | number, operation, description, force |
| **Bill of materials line** | position, description, quantity, material, supplier, article number, wear part or not |
| **Quotation** | number, date, price, valid until, follow-up date and who has it, outcome (open, won, lost), reason; the calculation behind it (hours for design, manufacture and tryout, material, cost per hour, calculated cost) and the post-calculation (the same, as used) |
| **Tryout loop** | loop number, date, press, press hours and rework hours, measured dimensions and how many were out, and the issues found: problem, station, cause, action, who has it and for when, solved or not |
| **Change** | number, what, why, origin (customer, internal, tryout, production), who asked, part revision before and after, status, cost, delay in days, who pays, price to the customer, invoiced or not |
| **Maintenance event** | date, type (regrind, preventive, repair, breakdown), strokes at the time, component, downtime, cost, millimetres ground off |
| **Step of the plan** | inquiry, quotation, order, design, manufacture, tryout, approval, delivery: planned start and end, and when it really began and ended |
| **Lesson** | title, text, problem, operation, material, the tool it came from |
| **Source** | a folder that was scanned, with its skip list |

Two rules hold everywhere:

- A value typed by a person is never overwritten by a scan, and it carries the name of who typed it (Settings, "Your name"). This holds for the attributes of a tool and for every field of every list row.
- A list row that came from a file is tied to that file and follows it, field by field, in the fields nobody typed. If a tryout report says "rework" and a person sets the loop to "approved", every later scan, also a full rescan, leaves "approved" and refreshes the rest of the row. A scan never erases a value with an empty one.
- A row typed by a person has no file and stays. A row read from a file that a person removed stays removed.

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

Some documents are read for what a manager asks of a tool project:

| Document | What is taken from it |
|---|---|
| Order confirmation | the promised delivery, as a date or a delivery week ("leveransvecka 27") |
| Time plan (a sheet with activity, start and end) | planned start and end of design, manufacture and tryout, and the planned delivery |
| Quotation | its own number, the lead time in weeks |
| Cost calculation | hours per kind, material, the cost per hour, the calculated cost |
| Post-calculation ("Efterkalkyl", "Post calculation") | the hours and material really used, the actual cost |
| Strip layout | the stations in order, from its operations line; strip width, pitch, press force, material utilisation, the designer |
| Set-up sheet | press, shut height, strokes per minute, lubricant |
| Change request | number, what changes, cost, delay in weeks, the new part revision |
| Measurement sheet of a tryout loop | number of dimensions measured and how many were out of tolerance |
| Maintenance log | millimetres ground off at a regrind, next to strokes, downtime and cost |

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
| Green | Entered by a person, with the name and the date. Never overwritten by a scan |

For tool V-2305 of the demo company the sources are, for example:

| Value | Source |
|---|---|
| Thickness 1.5 mm, 2 bends, 4 holes | measured in `BA-5512_U_channel_revB.step` |
| Material DP600 | `BA-5512 U-profil rev A.pdf` (the part drawing) |
| 8 stations, strip width 166 mm, pitch 104 mm | `Bandlayout_V-2305_revB.dxf` |
| Press force 980 kN | `Bandlayout_V-2305_revB.pdf` |
| Price 585 000 SEK | `Offert_V-2305_Beta.pdf` |
| Design 170 h, manufacture 560 h, tryout 60 h | `Kalkyl_V-2305.xlsx` |

Values that an engine estimated are labelled "(estimate)" wherever they are shown or printed. The number of stations and the station plan are taken from the strip layout when it lists its operations. Only when no document states them is the proposal of the feasibility engine shown, marked as a proposal. A press force estimated from the part model is computed for mild steel and scaled with the tensile strength of the real material (DP600: 620 / 330 = 1.88 times).

List rows carry the same information: a small green dot on a row says which fields a person changed, who and when.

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

"82 % similar" can be opened. For the open quotation Q24-044 (a stay in 1.5 mm S355MC) the nearest tool in the demo is V-2301, and the program lists:

```
Q24-044 Stag  vs  V-2301 Fästvinkel    82 % similar, 93 % of the weight compared
  Sheet material    100 %    S355MC  /  S355MC
  Tensile strength  100 %    480 MPa  /  480 MPa
  Drawn shape       100 %    no  /  no
  Tool type         100 %    progressive die  /  progressive die
  Stations           89 %    5  /  6
  Press force        75 %    223 kN  /  420 kN
  Bends              75 %    2  /  1
  Operations         57 %    pierce, trim, cut-off, bend  /  the same plus notch, restrike, pilot
  Sheet thickness    50 %    1.5 mm  /  2 mm
```

### 8.3 Estimates: case-based reasoning

The estimates follow the cycle of case-based reasoning (Aamodt and Plaza 1994): *retrieve* the most similar past cases, *reuse* their outcome, *revise* it with judgement, *retain* the new case. Estimating from similar earlier cases is one of the established families of cost estimation techniques (Niazi et al. 2006).

The estimate of a quantity is the similarity-weighted median of the five nearest tools that have a value for it. It is always shown with the lowest and highest value and with the tools themselves:

```
Q24-044 Stag, from the 5 nearest tools
  Price                      412 000 SEK   (245 000 to 585 000)   V-2301, V-2312, V-2411, 1187, V-2305
  Design hours                   120 h     (85 to 170)
  Manufacturing hours            410 h     (300 to 560)
  Hours used against calculated   +3 %     (-5 to +35)
  Tryout loops                     1       (1 to 4)
  Performance of these           100       (7 to 100)
```

Prices and hours of lost quotations are left out unless the user asks for them: no customer accepted them. "Hours used against calculated" comes from the post-calculations of the neighbours and is the correction to put on a new calculation. For a new inquiry, a neighbour counts only when at least half of the facts given could be compared with it.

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
| Late delivery | half a point per day, at most 10 |

One fact counts once. Cost over the price and hours over the calculation describe the same overrun, so only the larger of the two deductions is taken. Lateness is counted on the delivery; without a planned delivery, on the step that slipped most. An issue counts as open only while its loop is the last one and not approved. A score that rests on one kind of evidence only (for example one tryout loop and nothing else) is marked "little evidence".

Example: V-2305 scores 7, poor: four tryout loops (−24), two breakdowns (−20), 32 hours of unplanned downtime (−15), 35 % more hours than calculated (−14), two repairs (−10), delivered 31 days late (−10). The reason for weighting tryout loops heavily is the finding that projects run "from 1-6" test loops and that "an extra test loop can cost the entire profit margin of a project" (Jonsson, Stolt and Elgh 2020).

### 9.3 Completeness

For each phase the program knows which documents a tool should have by then: a part model or drawing at inquiry; a quotation and a cost calculation when quoted; an order, a strip layout, a tool model and a bill of materials in design; drawings or NC programs in manufacture; a tryout report and a measurement report in tryout; an approval when approved; a maintenance log in production. What is missing is listed with the reason it matters.

## 10. Lessons, checklists and housekeeping

**Lessons.** Companies want test feedback used not only to change the current tool but for "systematically formalizing and storing the knowledge to be used in coming tooling projects" (Jonsson, Stolt and Elgh 2020). The scan therefore turns every tryout issue that states a cause and an action, and every breakdown or repair that states a cause and an action, into a lesson, tagged with the problem, the operation and the material, and linked to the tool. In lessons-learned documents found in the folders, each paragraph becomes one lesson. People add their own. The Knowledge page shows which problems, operations and materials the lessons are about. In the demo company 27 lessons are collected, and springback is the most frequent problem.

**Checklists.** Four lists come with the sheet metal tooling profile: quotation review, design review, tryout loop, and hand-over with tool passport. Each item can carry a reason. A tick is stored on the tool with the date and the name of who ticked it, and it is written to the activity log. Moving a tool past a phase whose checklist is not signed off is possible, but the program names the open points first and the log records the decision.

**History of a tool.** Every change a person makes to a tool is written to the activity log with the name set under Settings and the time. The overview of the tool shows these entries in a "History" card, newest first, so a decision such as a moved phase, an approved change or a corrected date can be traced to a person. Entries of the scan itself are left out of the card.

**Housekeeping.** The start page lists findings about the state of the archive itself:

- files the scan was unsure about,
- files named "final", "old", "copy" or similar,
- superseded revisions and identical copies,
- files that are no longer on disk,
- a tool whose model and documents disagree on thickness,
- a tool approved without a saved lesson,
- a tool whose regrind is due,
- a quotation that has been open for more than 60 days.

Above the housekeeping, the start page lists what needs a decision:

- a tool that is past its promised delivery, or whose design, manufacture or tryout is behind its plan,
- a change request that has waited more than 14 days for a decision,
- a tryout action past the date it was promised for,
- a part model that is a newer revision than the newest part drawing,
- a quotation whose follow-up date has come or whose validity has run out,
- a tool that has used 90 % of its guaranteed life,
- a job that still counts as running although nothing was filed for two years.

**Plan and delivery.** Each tool has the steps of a tool project with a planned and an actual side. The planned side comes from the time plan and the order confirmation (section 4.2), or is typed. The actual side is the date of the first document of each kind, so it shows the latest day a step can have started; a typed date replaces it. From this follow the delivery list of the lifecycle board (promised date, days left, the step that is behind), the list of open tryout issues across all tools, and the share of tools delivered on time. While only the demo company is loaded, days are counted from the day after its newest file, and every page that shows them says so.

**Economy.** For each tool the calculation is set beside the post-calculation: hours per kind, material, cost. The margin is the price, plus the changes the customer pays for, minus the actual cost; before a post-calculation exists it is shown on the calculated cost and labelled so. Cost is hours times cost per hour plus material; the cost per hour comes from the calculation sheet or from Settings. The quotations page adds the hit rate by number and by value, per customer and per period, the calculated margin, and the average of hours used against hours calculated.

**The passport** is printed in two versions. The one for the press shop or the customer holds set-up data, stations, wear parts and maintenance history, and no price, hours, scores, lessons or commercial documents. The internal summary holds everything.

**Maintenance.** Each maintenance event records the stroke count. The regrind is due when the strokes since the last regrind exceed the planned interval, or the average interval so far if none is planned; the page says which of the two it is, because a tool that is always ground late looks on time against its own average. Downtime is split into planned (regrind, preventive) and unplanned (repair, breakdown). The stroke counter carries the date it was read. Millimetres ground off are summed against the regrind allowance, and strokes against the guaranteed tool life. Preventive die maintenance starts with recorded data (Ulrich 2013).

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
| 63 unit and integration tests: the scan of the demo company (308 files, 13 tools in three folder conventions and among loose files, nothing left for review), record content against the documents, search, similarity, scores, plan against actual, economy, rescan after changes, corrections, backup and restore. One test types values into rows that came from files, removes rows, and checks that a scan and a full rescan leave all of it as typed | all pass |
| 57 browser checks on every screen: previews of PDF, STEP, DXF and Excel, search, the inquiry assistant, a FEM run, reload, phone width | all pass, no console errors |
| 47 browser checks that the expected results printed in the course are what the program shows | all pass |
| 24 browser checks that edit rows the scan created, delete one, run a full rescan and then read the tool's change history | all pass |
| 15 checks of the desktop program on Linux: folder scan from disk, database file, restart, and refusal of foreign origins, cross-site requests and path traversal | all pass |
| Windows program | builds; not yet run on a Windows machine |

**The engines** are tested in their own projects. The cutting force of the FEM solver is shown beside the handbook value in every run so that a deviation is visible.

**Limits.**

- The demo company is invented. The program has not yet been evaluated on a real company archive. The first scan of a real drive will send more files to the review queue than the demo does; that is what the queue and the learned rules are for.
- Native CAD files are indexed by name, folder and date only. Geometry comes from STEP and DXF.
- Scanned paper without a text layer is indexed by name and folder. There is no OCR.
- Difficulty and performance are rules with default points, not fitted models. The framework paper (Menon et al. 2026) uses trained models on a synthetic data set; a company that wants fitted models needs its own history first, and this program is a way to collect it.
- Similarity weights are defaults.
- One user at a time. The name under Settings says who made a change; it is not a login. No access rights, no approval workflow, no CAD integration. The program does not replace an ERP system: hours are read from calculation and post-calculation sheets or typed, not booked.
- Planned dates need a document that states them (order confirmation, time plan) or a person who types them. A tool with neither shows "no date" and is counted as such.
- The checks of version 1.1 follow a review by an AI agent in the role of a department manager with twenty years in tooling. That is a structured reading of the program, not the judgement of a real manager; the next step is the same review by people who run a toolroom.
