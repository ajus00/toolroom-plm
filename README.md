# Toolroom PLM

A product lifecycle system for small tool shops, in which **the tool is the product**.

Point it at the folders your company already has. It finds the tool projects, reads the files, sorts them by what they are, and builds a searchable record of every tool: the part it makes, the strip layout, the bill of materials, the quotation, the tryout loops, the maintenance log and the lessons learned. Nothing is uploaded and nothing in your folders is changed.

| | |
|---|---|
| **Use it online** | <https://ajumenon.com/toolroom-plm/app/> (runs in your browser; your files stay on your computer) |
| **Windows program** | [ToolroomPLM-windows-x64.exe](https://github.com/ajus00/toolroom-plm/releases/latest/download/ToolroomPLM-windows-x64.exe) (one file, no installation) |
| **Project page** | <https://ajumenon.com/toolroom-plm/> |
| **Documents** | [Working principle](docs/WORKING_PRINCIPLE.md) · [Research basis](docs/RESEARCH.md) · [Course with exercises](docs/TEACHING.md) |

![Tool record with the plan against what happened, the part model and the economy of the job](docs/img/04-tool-overview.png)

## Why

Interview studies at Swedish stamping tool makers found that none of the six companies used a PDM system, that knowledge about earlier tools was "only available in the minds of the designers involved", and that "an extra test loop can cost the entire profit margin of a project" (Jonsson, Stolt and Elgh 2020). Designers reuse earlier tools when they know a similar one exists and when it worked well: "if the designer is not aware that a tool that could be interesting exists, reuse is not going to happen" (Jonsson, Stolt and Elgh 2021).

Commercial PLM is built around reference processes of large companies and is costly to introduce (Koomen 2018; Waldenmeyer and Hartman 2013), and it treats the sheet metal part as the product. For the tool maker the part is a requirement. The product is the die.

Toolroom PLM starts from what a small shop has: a shared drive with folders. See [docs/RESEARCH.md](docs/RESEARCH.md) for the sources and for which feature answers which finding.

## What it does

**Fills its own database.** Choose a folder. The scan finds tool projects whatever the folder convention is, reads PDF, Word, Excel, e-mail, STEP and DXF, and classifies each file into one of 33 document types (quotation, strip layout, tryout report, bill of materials, NC program and so on) from names and text in English, Swedish and German. Every decision shows its evidence. What the scan is unsure about waits in a review queue, and a correction can become a rule.

![Why a file was classified as it was](docs/img/06-file-step.png)

**Finds by part, feature, function and problem.** One search box over tools, parts, files and lessons. `springback dp600` also finds "återfjädring" and "Rückfederung". `type:tool bends:>=2 t:1..2` filters on features that were measured in the STEP model. Facets with counts narrow the result.

![Search with facets](docs/img/07-search.png)

**Shows similar tools and how they went.** Similarity is a weighted comparison of mixed attributes that can be opened and read line by line. Beside every similar tool stands its performance score, because a design that needed four tryout loops is not one to copy.

![Similar tools with performance](docs/img/05-tool-similar.png)

**Helps with the next quotation.** Drop the customer's STEP file into the new-inquiry assistant: it measures the part, lists the nearest earlier tools with their real prices, hours and tryout loops, proposes a press and shows the lessons to read first.

**More for the daily work**

- Lifecycle board from inquiry to production, by drag and drop, with a delivery list: promised date, days left, what is late and which step is behind
- Plan against actual for every tool: planned dates from the order confirmation and the time plan beside what happened
- Economy of every tool: calculated hours and cost beside the post-calculation, changes the customer pays for, and the margin
- Tryout log with issue, cause, action, who has it and for when; all open issues in one list; lessons are collected from it automatically
- Change log per tool: who asked, cost, delay, who pays, invoiced or not
- Maintenance log with stroke counter, regrind due dates, planned and unplanned downtime, guaranteed life
- Quotation log with hit rate by number and by value, per customer and per period, follow-up dates, calculated margin, and reasons for losing
- A start page that lists what is late and what waits for a decision before the housekeeping
- Every change carries the name of who made it; nothing a person typed is lost by a scan, not even by a full rescan
- Housekeeping findings: superseded revisions, "final_final" names, duplicates, missing files, a model and a drawing that disagree on thickness
- Checklists for quotation review, design review, tryout and hand-over, each with a reason, signed with name and date
- Nine calculators with formula and source: cutting force, bending force, flat length, springback, deep drawing, press selection, strip utilisation, regrind plan, tool cost per part
- Quick finite element check of a punching operation (Shear Cutting FEM Lab solver)
- Tool passport for printing in two versions (for the press shop or customer without prices, and an internal summary), CSV export of every list, backup as one zip of plain JSON
- Light and dark theme, works on a phone
- Profiles for sheet metal tooling, injection moulds and general products

## Try it in two minutes

1. Open <https://ajumenon.com/toolroom-plm/app/> or start the program.
2. Choose **Try it with the demo company**. The demo is an invented tool shop, "Demo Verktyg AB", with 308 files in three different folder conventions.
3. Watch the scan report: 13 tools, 13 parts, 27 lessons, nothing left to review.
4. Open tool **V-2305** and look at Plan and progress, Economy, Tryout, Maintenance and Similar tools.
5. Open **Start**: one tool is late, and a change request has waited months for a decision.
6. Search for `springback dp600`.

Then choose your own folder. [docs/TEACHING.md](docs/TEACHING.md) has nine exercises with answers.

## How it is built

One static web app (TypeScript, Preact, Vite) that runs fully in the browser and keeps its data in the browser's own database. The desktop program is the same app wrapped in a small Go program that serves it on `127.0.0.1`, reads folders directly and keeps one database file on disk. It makes no connection to the internet.

```
web/        the app: core (scan, search, similarity, scores), screens, engines
desktop/    the Go program that embeds the built app
tools/      generator of the demo company
docs/       working principle, research basis, course, screenshots
site/       the project page shown at ajumenon.com/toolroom-plm/
```

The engines of the [Sheet Metal Feasibility Checker](https://github.com/ajus00/sheet-metal-feasibility-checker) and the [Shear Cutting FEM Lab](https://github.com/ajus00/shear-cutting-fem-lab) are built in. Part models open in the [feature recognition tool](https://ajumenon.com/sheetmetal-fr/) with one click.

## Build and test

Needs Node 22 and Go 1.22 or newer (built and tested with Go 1.24).

```bash
cd web
npm ci
npm test            # 63 unit and integration tests on the demo company
npm run build       # static app in web/dist
npm run e2e         # 57 browser checks on every screen (needs Chrome; see tests/e2e/smoke.mjs)
npm run e2e:course  # 47 checks that the course's expected results are what the app shows
npm run e2e:edits   # 24 checks that what a person types survives a full rescan and is logged with a name

cd ../desktop
./build.sh          # web app + programs for Windows, macOS and Linux in dist/release
```

The demo company is generated by `python3 tools/make_demo.py` (needs reportlab, openpyxl, python-docx and Pillow).

### What has been tested

| Check | Result |
|---|---|
| Unit and integration tests of scan, search, similarity, scores, plan and economy, rescan, corrections, backup; one of them checks that typed values and removed rows survive a scan and a full rescan | 63 pass |
| Browser test of every screen on the demo company | 57 checks pass, no console errors |
| Browser test of the expected results printed in the course | 47 checks pass |
| Browser test that edits scanned rows, deletes one, runs a full rescan and reads the change history | 24 checks pass |
| Desktop program on Linux: folder scan, database on disk, restart, request guards | 15 checks pass |
| Windows program | builds with icon and version information; the Windows-specific parts (folder chooser roots, opening files in Explorer) have not yet been run on a Windows machine |

## Limits you should know

- Native CAD files (SOLIDWORKS, CATIA, NX and others) are indexed by name, folder and date. Geometry is read from STEP and DXF.
- Scanned paper without a text layer is indexed by name and folder. There is no OCR.
- The scores are structured rules of thumb with default points. They are not fitted to any company's data. Each one shows its rules so that you can disagree with a line.
- Estimates come from your own earlier tools. With few tools they are rough, and the app shows the tools behind every number.
- The browser version asks for folder access again after a restart of the browser. The desktop program does not.
- One user at a time. There is no server and no sharing between computers other than the backup file. The name under Settings says who made a change; it is not a login.
- Hours and costs are read from calculation and post-calculation sheets, or typed. The program does not book time and does not replace an ERP system.
- Planned dates need a document that states them (an order confirmation, a time plan) or a person who types them.

## Citation

If you use this software in research, please cite the software (see `CITATION.cff`) and the framework it implements:

> Menon, A. S., Stolt, R., Elgh, F., Jonsson, K.-J. (2026). A Framework for Knowledge Reuse in Sheet Metal Forming Tooling Design: From Tacit Expertise to Data-Driven Decision. *Metals* 16(9), 1043. <https://doi.org/10.3390/met16091043>

## Licence

MIT. See `LICENSE` and `THIRD_PARTY_NOTICES.md`. Every company, person and price in the demo data is invented.
