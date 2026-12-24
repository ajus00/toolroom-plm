# Changelog

## 1.1.0 (2026-12-24)

The program was reviewed from the chair of a department manager with twenty years in tooling (an AI agent in that role, reading the code and the demo). The review found three ways in which a scan could undo what a person had typed, several numbers that were wrong or unlabelled, and little support for the questions a manager asks: what is late, what waits for my decision, what did the tool earn. This release answers that review.

**Nothing a person typed is lost**

- A field typed on a row that came from a file (a tryout result, a solved issue, a maintenance cost, a planned date, who pays for a change) is kept by every later scan, also by a full rescan. The file's side of the row is refreshed around it. A scan never erases a value with an empty one.
- A row a person removed stays removed.
- Every typed value and every change in the activity log carries the name set under Settings, "Your name". Rows show who changed which fields, and when.
- A full rescan asks first and says what is kept. A folder read by an older version offers the full rescan that picks up the new facts.

**Read from the documents**

- Promised delivery from the order confirmation (date or delivery week), planned start and end of design, manufacture and tryout from the time plan.
- Post-calculation sheets: hours and material really used, actual cost. Calculation sheets: cost per hour and calculated cost.
- The stations of the strip layout, from its operations line, instead of the proposal of the part model. The proposal stays for comparison and is marked as one.
- Change requests with number, cost, delay and part revision. Set-up sheets with press, shut height, stroke rate and lubricant. Measurement sheets per tryout loop. Millimetres ground off at a regrind. The designer. The quotation's own number.

**Numbers put right**

- A press force estimated from the part model is scaled with the strength of the real material and labelled as an estimate everywhere, also in print.
- A quotation is never numbered with the customer's part number.
- Lateness is counted once in the performance score, and so is the overrun (cost against price or hours against calculation, the larger). A tryout issue counts as open only while its loop is the last one and not approved.
- A step of the plan appears only when a document or a person gives it: old jobs with three files no longer show a finished design.
- Lessons take their operation from the station only when the station plan is the real one.
- Search: `is:` and `has:` match whole values; a filter that cannot be read is named instead of dropped; "No record contains: x" replaces "Not understood as a filter".
- Estimates leave out lost quotations unless asked, and a neighbour of an inquiry counts only when half of the facts given could be compared.

**For the person who runs the department**

- Start page: "Late and due in 14 days", "Needs a decision" (late tools, steps behind plan, change requests waiting, tryout actions past their date, a part model newer than the drawing, quotations to follow up) above the housekeeping; share of tools delivered on time.
- Lifecycle board with two more views: the delivery list (promised date, days left, the step that is behind) and all open tryout issues with who has them and for when. Both print and export.
- Tool record: "Plan and progress" (planned against happened) and "Economy" (calculation against post-calculation, changes the customer pays, margin). A "History" card lists what people changed on the tool, with name and date.
- Tryout: owner and date per issue, press hours and rework hours per loop, hours against the calculation, measured dimensions out of tolerance.
- Changes: who asked, revision before and after, status, cost, delay, who pays, price, invoiced; totals per tool; CSV.
- Maintenance: planned interval or average so far, said openly; planned and unplanned downtime; stroke counter with its date; guaranteed life and regrind allowance; printable regrind list.
- Quotations: period (year, last 12 months), hit rate by number and by value, per customer, calculated margin, valid until, follow-up date and who has it, hours against calculation.
- New inquiry: no pre-filled material, a warning when the job was quoted before, the estimate saved with the record as a draft quotation and a note.
- Passport in two versions: for the press shop or customer (set-up data, stations, wear parts, no money) and an internal summary.
- Checklists signed with name and date; moving a tool past an unsigned checklist names the open points and logs the decision.
- Settings: your name, cost per hour for design, manufacture and tryout, CSV with a decimal comma.
- Search filters `is:late`, `is:behind`, `has:openissue`, `has:openchange`, `has:postcalc`, `designer:`, `press:`.

**Demo, course and tests**

- The demo company has 308 files: order confirmations with delivery weeks, time plans, post-calculations, set-up sheets, and costs that add up. Days are counted from the day after its newest file while only the demo is loaded.
- The course has a ninth exercise, "Monday morning: what is late, and what did it earn?".
- 63 unit and integration tests, 57 browser checks, 47 checks of the course, and a new browser test of 24 checks that edits scanned rows, runs a full rescan and reads the change history.

Not in this release, and why, is listed in the review document: several users at once, hours booked from an ERP system, OCR, press counters, native CAD, fitted scores, access rights, a capacity view.

## 1.0.0 (2026-12-18)

First release.

- Tool-centred records with nine lifecycle phases, stations, bill of materials, quotations, tryout loops, changes, maintenance, milestones, checklists and lessons.
- Folder scan that finds the tool projects in an unsorted company folder, reads PDF, Word, Excel, e-mail, STEP and DXF, classifies every file with visible evidence and builds the records. Every scanned value keeps its source file; values typed by a person are never overwritten.
- Revision chains, duplicate detection, missing-file detection and a review queue whose corrections can become rules.
- One search over tools, parts, files and lessons with English, Swedish and German trade synonyms, numeric filters, facets and saved searches.
- Similar tools by Gower's coefficient with a per-attribute explanation, estimates from the nearest earlier tools, and difficulty, performance and completeness scores built from readable rules.
- New-inquiry assistant: drop a STEP part and get the features, the similar tools, price and hour estimates, the press that fits and the lessons to read.
- Engines of the Sheet Metal Feasibility Checker and the Shear Cutting FEM Lab built in; nine calculators with formula and source.
- Lifecycle board, quotation log with hit rate and lost reasons, maintenance planner with regrind due dates, tool passport for printing, CSV export, backup and restore.
- Profiles for sheet metal tooling, injection moulds and general products.
- Web app that runs fully in the browser, and a single-file desktop program for Windows, macOS and Linux with direct folder access and a database file on disk.
