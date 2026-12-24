# Toolroom PLM: course with exercises

A hands-on course in nine exercises on an invented tool shop, "Demo Verktyg AB". It can be done alone in about 100 minutes or taught in two 50-minute sessions. Every exercise has an expected result. The expected results are checked against the real program by an automated browser test (`web/tests/e2e/course.mjs`, 47 checks), so the course and the program cannot drift apart.

**For:** tool designers, project managers and owners of small tool shops; engineering students in product development and production.

**You need:** a computer with a browser. Open <https://ajumenon.com/toolroom-plm/app/>, or start `ToolroomPLM-windows-x64.exe`. Nothing has to be installed and nothing is uploaded.

**After the course you can**

1. explain why the tool, not the part, is the product in a tool shop, and name the phases of its life;
2. let the program build a database from a folder and judge whether the result is right;
3. read why a file was classified as it was, and teach the program a rule;
4. find earlier tools by part, feature, function and problem;
5. read a similarity score, its coverage and an estimate, and say when not to trust them;
6. calculate the difficulty and performance scores by hand;
7. prepare a quotation from similar tools in ten minutes;
8. keep a tool record alive through tryout and production;
9. see which tools are late, what waits for a decision, and what a finished tool earned.

---

## Background in five minutes

**The tool is the product.** A stamping tool maker sells dies. The customer's sheet metal part is the requirement the die has to meet. A system that puts the part at the centre fits the customer, not the tool maker. Here the central record is the tool, and it moves through nine phases: Inquiry, Quoted, Design, Manufacture, Tryout, Approved, In production, Retired, and Quote lost.

**Why it matters.** In interviews at six Swedish tool makers, none used a PDM system, and what was known about earlier projects was "only available in the minds of the designers involved". Projects ran one to six test loops, and "an extra test loop can cost the entire profit margin of a project" (Jonsson, Stolt and Elgh 2020). Designers reuse earlier tools only if they know a similar one exists and if it "has been proven to work well in production" (Jonsson, Stolt and Elgh 2021).

**The principle of the program.** Read the folders that exist; show the reason for every conclusion; make earlier tools findable; keep everything on the user's computer.

**Three colours to remember.** Beside each value in a record is a dot. Blue: read from a file. Brass: computed from geometry. Green: typed by a person, and never overwritten by a scan, not even by a full rescan. A typed value carries the name set under Settings, "Your name".

---

## Exercise 1 · Let the database fill itself (10 min)

**Do**

1. Open the app. On the start page choose **Try it with the demo company**.
2. Watch the scan pass through its stages: list, find the projects, read, build.
3. Read the scan report.

**Expected result**

| On the report | Value |
|---|---|
| Files sorted | 308 |
| Tools | 13, all new |
| Lessons found | 27, from tryouts, repairs and notes |
| Need a look | 0 |
| Below the bars | 308 new, 2 skipped (a lock file and `Thumbs.db`), 1 identical copy found |

The bars show what the files are: 41 tool components, 32 tool drawings, 28 NC programs, 24 tryout reports, 24 strip layouts, 22 tool design models, 16 quotations, 16 cost calculations and so on.

**Look closer.** Open **Folders** in the menu, then **Files**. The demo drive holds three different folder conventions:

```
Projekt/2023/V-2305 U-profil Beta/01 Förfrågan … 08 Underhåll
Projekt/2024/24-112 Mounting plate Gamma/Design, Manufacturing, Delivery …
Gamla projekt/verktyg 1187 konsol/           (everything in one folder)
Offerter 2024/Offert_Q24-044_Epsilon_Stag.pdf  (loose files)
```

**Questions**

1. Tool Q24-044 has no folder of its own. How did the program know that three files belong together?
2. Why are tools Q24-031 and Q24-052 in phase "Quote lost" and not deleted?

<details><summary>Answers</summary>

1. The files share the number Q24-044 in their names (the quotation, the cost calculation and the part model). Files outside any project that share a number are grouped into one.
2. A lost quotation is still an estimate of what a similar tool would cost. With hit rates as low as 2 to 5 % in a quotation chain, most estimating work is for tools that are never built. The program found the outcome in the reply e-mails in the folder "Förlorade".
</details>

---

## Exercise 2 · Read a tool record and its sources (10 min)

**Do**

1. Open **Tools** and then tool **V-2305 · U-profil**.
2. On the Overview tab, read the card "Plan and progress", then hover over the dots beside thickness, stations, press force and sold price.
3. Open the tabs Files, Tryout, Maintenance and Bill of materials.

**Expected result**

| Value | Dot | Source |
|---|---|---|
| Sheet thickness 1.5 mm | brass | measured in `BA-5512_U_channel_revB.step` |
| Bends 2, holes 4 | brass | the same model |
| Sheet material DP600 | blue | `BA-5512 U-profil rev A.pdf` |
| Stations 8, strip width 166 mm, feed pitch 104 mm | blue | `Bandlayout_V-2305_revB.dxf` |
| Press force 980 kN | blue | `Bandlayout_V-2305_revB.pdf` |
| Sold price 585 000 SEK | blue | `Offert_V-2305_Beta.pdf` |
| Design 170 h, manufacturing 560 h, tryout 60 h | blue | `Kalkyl_V-2305.xlsx` |

The tabs show 46 files, 8 stations, 4 tryout loops, 13 bill-of-materials lines, 5 maintenance events (stroke counter at 131 000) and 9 lessons.

"Plan and progress" puts what was planned beside what happened. The planned dates come from the time plan (`Tidplan V-2305.xlsx`) and the promised delivery from the order confirmation: delivery promised 2023-07-07, ready 2023-08-07, 31 days late.

The tab **Stations** lists the 8 stations of the strip layout, read from its operations line: pilot holes, piercing, notching, pre-bending, bending, calibration, an idle station and the cut-off. Below it, "Proposal from the part model" shows what the feasibility engine would propose from the STEP model alone: 5 stations. The real strip has pilots, an idle station and a calibration station that no geometry rule can know. On a tool without a strip layout the proposal is shown instead, marked as a proposal and as an estimate.

**Now change something.** Choose **Edit** on "The part it makes" and set the annual volume to 120 000. Save. The dot beside it is green. Go to **Folders** and choose **Scan again**. The value is still 120 000.

**Questions**

1. Why is thickness taken from the model and not from the quotation text?
2. What happens if the strip layout is replaced by revision C with 9 stations and the folder is scanned again?

<details><summary>Answers</summary>

1. The model is the requirement itself; a number in a text can be a typing error or belong to another revision. When model and documents disagree by more than 0.05 mm, the start page reports it as a finding.
2. Revision B is marked superseded, revision C becomes the latest, and stations changes to 9 with a blue dot pointing at the new file. If a person had typed the number of stations by hand (green dot), it would stay as typed.
</details>

---

## Exercise 3 · Why was this file classified like that? (10 min)

**Do**

1. Open **Files**, type `offert` in the filter and click `Offert_V-2305_Beta.pdf`.
2. Read the box "Why Quotation".
3. Close it, clear the filter, choose the document type **Part drawing** and open `1187 ritning final_ny.pdf`.

**Expected result**

```
Offert_V-2305_Beta.pdf  →  Quotation, high confidence, 90 %
  +4.0   name      name contains "offert"
  +3.2   folder    folder "02 Offert"
  +3.2   content   text contains "offertnummer"
  +1.8   content   heading contains "offert"
  Also considered: Tool drawing

1187 ritning final_ny.pdf  →  Part drawing, medium confidence, 47 %
  +2.4   name      name contains "ritning"
  +1.4   content   heading contains "drawing"
  +0.3   ext       .pdf
  Also considered: Tool drawing (folder "verktyg 1187 konsol")
```

The second file is less certain: "ritning" (drawing) fits both a part drawing and a tool drawing, and the folder name says "verktyg" (tool). The file is also flagged for its name: "final" hides which version is valid.

**Teach it a rule.** Suppose your company keeps all tool drawings in folders called "Ritn". In the side panel of any file, set the type under "Not right? Set the type", choose what to remember (only this file, the folder name, the extension, or a word in the name) and press **Apply**. The rule is used at once and in every later scan. Rules are listed under **Folders**, "Rules you taught", where they can be removed.

**Calculate the confidence by hand.** For the quotation, the winner has s₁ = 4.0 + 3.2 + 3.2 + 1.8 = 12.2 and the runner-up s₂ = 2.14.

```
strength   = 1 − e^(−12.2 / 3)          = 0.983
margin     = (12.2 − 2.14) / 12.2       = 0.825
confidence = 0.983 · (0.5 + 0.5 · 0.825) = 0.90
```

**Questions**

1. Why does the program not use a trained AI model for this?
2. At what confidence does a file go to the review queue?

<details><summary>Answers</summary>

1. A small company has no labelled data to train on, and the engineer has to be able to see and correct the reason. An additive score gives both. A correction becomes a rule in one click.
2. Below 0.35. From 0.60 the confidence is shown as high.
</details>

---

## Exercise 4 · Find by part, feature, function and problem (15 min)

Open **Search** (or press `/` anywhere).

| # | Type this | Expected |
|---|---|---|
| a | `springback dp600` | 8 results. A line says "Also searched: springback → aterfjadring". The first hits are lessons written in Swedish, then tool V-2305 |
| b | `återfjädring` | 17 results: the same lessons and more, found from the Swedish word |
| c | `type:tool bends:>=2` | 6 tools with two or more bends, among them V-2312, V-2411, V-2305 and Q24-044 |
| d | `cat:quote customer:alfa` | 3 quotations for Alfa Outdoor AB: V-2411, V-2301 and 1187 |
| e | `is:superseded` | 10 older revisions, for example `Bandlayout_V-2415_revA.dxf` |
| f | `burr` | 13 results, among them the Swedish lessons about "grad" |

**Then use the facets.** After search (a), click **Problem: Springback** and **Material: DP600** in the left column instead of typing.

**The five aspects**

| Aspect | Example filter | Where the value comes from |
|---|---|---|
| Part | `mat:dp600 t:1..2 customer:beta` | drawing, quotation, model |
| Feature | `bends:>=2 holes:<6 drawn:yes` | measured in the STEP model |
| Function | `op:hem`, `op:draw` | strip layout and station plan |
| Problem | `problem:crack`, `problem:galling` | tryout reports and maintenance logs |
| Situation | `phase:production year:2024 cat:tryout` | the record |

**Questions**

1. A colleague remembers "that bracket with the folded edge for the outdoor customer, about a millimetre thick". Write a query.
2. Why do superseded revisions rank lower instead of being hidden?

<details><summary>Answers</summary>

1. For example `op:hem customer:alfa t:0.8..1.2`. It finds V-2411 Falsad konsol (hemmed bracket, 1 mm HC340LA, Alfa Outdoor AB).
2. An old revision is sometimes exactly what is needed, for example to see what was changed and why. Hiding would make the archive lie. Ranking lower keeps the valid revision first.
</details>

---

## Exercise 5 · Similar tools, coverage and estimates (10 min)

**Do**

1. Open tool **Q24-044 · Stag** (an open quotation for a stay in 1.5 mm S355MC).
2. Open the tab **Similar tools**.
3. Click the first similar tool to open the comparison.

**Expected result**

| Similar tool | Similarity | Compared on | Performance |
|---|---|---|---|
| V-2301 Fästvinkel | 82 | 16 attributes, 93 % of the weight | good |
| V-2312 Z-konsol | 81 | 16 attributes, 93 % of the weight | good |
| V-2411 Falsad konsol | 80 | 16 attributes, 93 % of the weight | not proven yet (in design) |

The comparison with V-2301 shows sheet material, tensile strength, drawn shape and tool type at 100 %, stations at 89 % (5 against 6), press force at 75 % (223 against 420 kN) and sheet thickness at 50 % (1.5 against 2 mm).

Estimates from the five nearest tools. Lost quotations are left out, because no customer accepted their price; the box "Count lost quotations too" puts them back:

| | Estimate | Range |
|---|---|---|
| Price | 412 000 SEK | 245 000 to 585 000 |
| Design hours | 120 h | 85 to 170 |
| Manufacturing hours | 410 h | 300 to 560 |
| Tryout hours | 46 h | 28 to 60 |
| Hours used against calculated | +3 % | −5 to +35 |
| Tryout loops | 1 | 1 to 4 |

"Hours used against calculated" is new knowledge that only a post-calculation gives: what these tools really took compared with their own calculation.

**Check one by hand.** Similarity for one number is 1 − |a − b| / range. The stations in the demo range from 1 to 10, so the range is 9. Q24-044 has 5 stations and V-2301 has 6: 1 − 1/9 = 0.89, shown as 89 %.

**Questions**

1. V-2312 is almost as similar as V-2301 but is made for DC01 (Rm 330 MPa), not S355MC (Rm 480 MPa). What should the designer take from it, and what not?
2. What does a coverage of 30 % tell you?

<details><summary>Answers</summary>

1. The strip concept, station order and cost level are comparable: same thickness, same number of bends and stations. Springback compensation and cutting clearance are not: they depend on strength. For those, V-2301 in the same material is the better case. This is why the comparison lists each attribute.
2. Only 30 % of the weight could be compared because values are missing on one side. A high similarity on a low coverage means "equal in the few things we know". Exercise 7 shows an example.
</details>

---

## Exercise 6 · Calculate the scores by hand (10 min)

The scores are sums of rules. The full tables are in the [working principle](WORKING_PRINCIPLE.md#9-the-three-scores).

**a) Performance of V-2305.** Facts from the record: 4 tryout loops; no open issue after the last loop; 2 breakdowns and 2 repairs in the maintenance log with 6 + 9 + 12 + 5 = 32 hours of downtime (the regrind does not count); 1 064 hours used against 790 calculated; actual cost 688 760 SEK against a price of 585 000; delivered 31 days after the promised date.

| Rule | Calculation | Points |
|---|---|---|
| Start | | 100 |
| Tryout loops beyond the first, 8 each | 3 × 8 | −24 |
| Breakdowns, 10 each | 2 × 10 | −20 |
| Unplanned downtime, half a point per hour, at most 15 | 32 / 2 = 16, capped | −15 |
| Hours against calculation, 0.4 per percent over, at most 15 | 35 % × 0.4 | −14 |
| Repairs, 5 each | 2 × 5 | −10 |
| Late delivery, half a point per day, at most 10 | 31 / 2 = 15.5, capped | −10 |
| **Performance** | | **7, poor** |

Cost against the quotation would give 18 % × 0.5 = 9 points. It is not taken as well: cost over the price and hours over the calculation describe the same overrun, so only the larger of the two counts. In the same way lateness counts once, on the delivery.

Open the Performance card of V-2305 and choose "How this number is built". The six lines are there.

**b) Difficulty of V-2415** (bracket with embossing: 1.2 mm DP780 with Rm 823 MPa, 1 bend, drawn shape, 10 stations, design-for-manufacture score 77, 8 different operations including embossing, progressive die).

<details><summary>Answer</summary>

| Rule | Points |
|---|---|
| Material strength over 700 MPa | 18 |
| Drawn shape | 15 |
| 9 to 12 stations | 12 |
| Design findings, score under 80 | 6 |
| More than six different operations | 5 |
| Progressive die | 5 |
| 1 bend | 3 |
| Embossing | 3 |
| **Difficulty** | **67, difficult** |
</details>

**Questions**

1. V-2305 has a difficulty of only 30 (moderate) and still performed poorly. What does that tell the next designer?
2. The points are defaults. Who should change them, and on what basis?

<details><summary>Answers</summary>

1. The difficulty rules do not see everything. The tryout log shows the cause: springback of DP600 in a U-profile, a crack in a radius that was too small, galling on uncoated bending steel. That is exactly the knowledge the lessons keep, and why the performance score is shown beside every similar tool.
2. The company, once it has its own history: for example by comparing the difficulty score of finished tools with their tryout loops. Until then the scores are a structured checklist, not a measurement.
</details>

---

## Exercise 7 · A quotation in ten minutes (15 min)

**The case.** Beta Automotive AB sends an inquiry for a new U-shaped bracket in **DP600, 1.5 mm, with two bends**. They want a price by tomorrow.

**Do**

1. Open **New inquiry**.
2. Set sheet material **DP600**, thickness **1.5**, bends **2**. (If you have the STEP file of the part, drop it on the page instead: thickness, size, bends, holes and a station proposal are then read from the model.)
3. Read the page from top to bottom.

**Expected result**

| Most similar earlier tools | Similarity | Performance |
|---|---|---|
| V-2305 U-profil | 100 | poor |
| V-2415 Fäste med prägling | 69 | not proven yet |
| Q24-044 Stag | 67 | not proven yet |
| V-2312 Z-konsol | 63 | good |

Under each tool stands "compared on 4 attributes (31 % of the weight)": only material, strength, thickness and bends could be compared. The difficulty card shows 18, easy, from these three facts alone.

| What similar tools cost and how they went | Estimate | Range |
|---|---|---|
| Price | 538 000 SEK | 298 000 to 742 000 |
| Design hours | 160 h | 85 to 210 |
| Manufacturing hours | 520 h | 300 to 690 |
| Hours used against calculated | +3 % | −5 to +35 |
| Tryout loops | 2 | 1 to 4 |

Lessons from those tools, among others:

- Springback of 4° on both flanges. Cause: DP600, too little overbending. Action: overbending and calibration with a cam.
- Crack in the radius at pre-bending. Cause: radius too small for DP600. Action: radius increased from 1.5 to 2.5 mm.
- Galling on the bending steel. Cause: uncoated steel. Action: PVD coating.
- Punch Ø5 broke in production after 52 000 strokes: 9 hours of downtime.

**What the designer does with it**

1. The nearest tool is the company's own V-2305, sold for 585 000 SEK, and it needed four tryout loops. The price estimate of 538 000 is pulled down by simpler tools in the list. Quoting under 585 000 would repeat a known loss.
2. The four lessons go straight into the concept: larger bend radius from the start, coated bending steel, an adjustable calibration station, stronger lifters. Each of them cost a loop last time.
3. The quotation review checklist asks for exactly this: "Similar earlier tools were looked up, with their real cost" and "Number of tryout loops is estimated from similar tools".
4. Add more facts (holes, stations, press force, operations) and watch the coverage rise and the list change. Then choose **Create the tool record**: the inquiry becomes a tool in phase Inquiry. The estimate is kept with it: as a draft quotation to correct, and as a note that names the tools it came from.

**Questions**

1. Similarity 100 % with coverage 31 %: is V-2305 identical to the new part?
2. The estimate for tryout loops is 2, the nearest case had 4. Which number goes into the calculation?

<details><summary>Answers</summary>

1. No. It is equal in the four attributes that could be compared, which is 31 % of the weight. With the model dropped in, about a dozen attributes are compared, and between two complete records sixteen.
2. That is a judgement. The estimate is a median over the nearest tools and is only as good as the cases. Here the nearest case is by far the closest and is the company's own experience in the same material and shape, so its four loops are the realistic risk unless the lessons are designed in. The program shows the cases so that this judgement can be made.
</details>

---

## Exercise 8 · Keep the record alive (10 min)

A database that fills itself from folders still needs the things nobody writes into a file.

**Do**

1. Open **Lifecycle board**. Drag tool **V-2407 Tråg** from Tryout to Approved. The program says that the tryout checklist is not signed off. Choose to move anyway; the activity log says so.
2. Open the tool, tab **Tryout**, and add a loop: date today. Then add an issue to it with problem "Wrinkling", a cause, an action, who has it and for when.
3. Tab **Lessons**: add a lesson in your own words.
4. Tab **Checklists**: tick three items of "Hand-over and tool passport".
5. Choose **Passport** at the top and look at both print views: the one for the press shop or customer (set-up data, stations, wear parts, no money) and the internal summary.
6. Open **Maintenance** in the menu. Is a regrind overdue? Which tool comes next?
7. Open **Settings**, **Backup**, and save a backup file.

**Expected result**

- The start page counts the new phase and the new lesson. The activity list shows what changed.
- The performance of V-2407 drops by 8 points for the extra loop.
- Maintenance: no regrind is overdue. V-2301 comes next with 13 333 strokes left; V-2305 has 29 000 left. Both are judged against the average of past regrinds, because no planned interval is set; the page says so.
- The backup is one zip file of plain JSON. It can be opened in the browser version and in the desktop program.

**Question.** After this exercise the folder is scanned again. What happens to the loop and the lesson you typed?

<details><summary>Answer</summary>

They stay. A row that came from a file is tied to that file and follows it, but only in the fields nobody typed: a result, a cost or a date you corrected stays as you typed it, also after a full rescan. Rows typed by a person have no file and are never touched by a scan. A row you removed stays removed.
</details>

---

## Exercise 9 · Monday morning: what is late, and what did it earn? (10 min)

The person who runs the department opens the program with three questions: which tools are late, what waits for my decision, and did the last tools earn money?

The demo company ends in December 2024. While only the demo is loaded, "late" and "days left" are counted from 2024-12-17, the day after its newest file, and the pages say so. With your own folders, today's date is used.

**Do**

1. Open **Start**. Read the cards "Late and due in 14 days" and "Needs a decision".
2. Open **Lifecycle board**, choose **Delivery list**, then **Open issues**.
3. Open tool **V-2305 · U-profil** and read the card "Economy" on the Overview.
4. Open its tab **Changes** and click change ECR-031. Set the status to approved, "Who pays" to the customer and the price to the customer to 45 000. Save, and read Economy again.
5. Open **Quotations** in the menu.

**Expected result**

| Where | What it shows |
|---|---|
| Start, key figures | Delivered on time: 40 %, 2 of 5 tools with a promised date |
| Start, "Late and due in 14 days" | V-2407 Tråg, promised 2024-12-06, 11 days late. Next step in red: tryout, planned 2024-12-01 |
| Start, "Needs a decision" | Change ECR-031 on V-2305 has waited 258 days for a decision. The part model of V-2305 is revision B, the newest drawing is revision A |
| Delivery list | 1 late, 2 without a promised date (the old jobs 1203 and 1187, never closed). V-2415 has 45 days left, V-2411 has 52 |
| Open issues | 1 open tryout issue, on V-2407. Nobody is named for it |
| V-2305, Economy | 790 h calculated, 1 064 h used. Cost 524 600 SEK calculated, 688 760 actual. Price 585 000. Margin −103 760 SEK, −17.7 % |
| After step 4 | Margin −58 760 SEK: a change the customer pays for is income |
| Quotations | Hit rate 83 % by number and 79 % by value. Calculated margin 11.3 %. Hours against calculation +7.5 %, over 5 tools |

**Questions**

1. V-2305 was calculated with a margin of 10 % and ended at −17.7 %. Where did the money go?
2. Where does the promised delivery date come from, and what happens if you type another one?
3. The hit rate is 83 % by number but 79 % by value. What does the difference say?

<details><summary>Answers</summary>

1. Into 274 hours more than calculated: tryout took 148 hours instead of 60, manufacturing 702 instead of 560, design 214 instead of 170. Four tryout loops instead of the one or two that were priced. The lessons in exercise 7 are what those hours bought.
2. From the delivery week in the order confirmation; without one, from the time plan, and without that from the lead time in the quotation counted from the order. A date you type is kept by every later scan and carries your name. The date the tool was ready stays as the documents show it.
3. The lost quotations were larger than the average won one. A shop can win most of its quotations and still lose the big jobs; the value figure shows it.
</details>

---

## Optional · The engineering tools (10 min)

1. Open **Calculators**, "Cutting force and clearance". Material DP600, thickness 1.5 mm, cut length 240 mm.

   By hand: F = L · t · c · Rm = 240 · 1.5 · 0.75 · 620 = 167 400 N = **167 kN**. Clearance 11 % per side = 0.165 mm. Smallest safe punch d = 4 · c · Rm · t / 1800 = **1.55 mm**. The calculator shows the same numbers, with formula and source.

2. Open **Shear cutting FEM** under Calculators and run a Ø10 punch in 1.5 mm DP600. The result shows the cutting force beside the handbook value, the edge zones (rollover, burnish, fracture, burr) and the expected punch life.

3. Open a part model under **Files** and look at the 3D view, the flat pattern and the design findings. These come from the engine of the Sheet Metal Feasibility Checker.

---

## Quiz

1. Name the product, and the requirement, in a tool shop.
2. Which three kinds of evidence does the classifier use besides the file name?
3. What do the blue, brass and green dots mean?
4. Why is a lost quotation kept?
5. What is coverage, and why is it shown beside similarity?
6. What lowers the performance score most?
7. What happens to a value you typed when the folder is scanned again?
8. Where is your data stored in the online version?

<details><summary>Answers</summary>

1. The tool is the product; the customer's part is the requirement.
2. Any three of: folder names, text content, table shape, geometry, extension, rules learned from corrections.
3. Read from a file; computed from geometry; entered by a person.
4. It is an estimate for a similar job, and the reason for losing is knowledge.
5. The share of attribute weight that could be compared. A high similarity over few attributes means little.
6. Tryout loops beyond the first (8 points each) and breakdowns (10 each). Hours over the calculation and a late delivery count too, each once.
7. Nothing. It is never overwritten, not by a full rescan either, and it carries the name of who typed it.
8. In the browser's own storage on your computer. Nothing is uploaded.
</details>

---

## Discussion questions for a class

1. Jonsson, Stolt and Elgh (2021) found that designers only reuse tools that performed well. How would you measure "performed well" in your company? Compare with the rules of the performance score.
2. The classifier is a transparent rule system; the framework paper (Menon et al. 2026) uses trained models with explanations. When is each the better choice?
3. A scan of your real shared drive will leave files in the review queue. What share would be acceptable to you, and how many rules would you expect to teach?
4. Which knowledge in your company exists only in someone's head? Which exercise above would capture it?
5. What should a system like this *not* do, so that it stays usable for a company with ten employees?

---

## Notes for the teacher

**Session plan (2 × 50 min)**

| Time | Part |
|---|---|
| 0:00 | The tool as product; the interview findings (5 slides of the presentation) |
| 0:10 | Exercise 1 together on the projector |
| 0:20 | Exercises 2 and 3 in pairs |
| 0:40 | Collect: what surprised you? |
| 0:45 | Break |
| 0:50 | Exercises 4 and 5 in pairs |
| 1:10 | Exercise 6 by hand on paper, then check in the program |
| 1:20 | Exercise 7 as a role play: one is the customer, one the designer |
| 1:30 | Exercise 9 on the projector: what would you decide on Monday morning? |
| 1:40 | Discussion question 4 |

**Common misunderstandings**

- "The program moves my files." It does not. It only reads.
- "The similarity is an AI judgement." It is a weighted average that can be opened line by line.
- "A high similarity means I can copy the tool." Look at coverage and performance first.
- "The scores are measurements." They are rules of thumb with default points.

**Using your own folders after the course**

1. Start with one year of projects, not the whole drive.
2. Read the scan report: how many tools were found, how many files wait for review?
3. Work through the review queue once and let the corrections become rules.
4. Check three tools you know well: are the values right, and do the dots point at the right files?
5. Add the folders that never should be scanned (private, personnel) to the skip list under Folders.
6. Save a backup.

## Glossary

| Term | Meaning |
|---|---|
| Tool, die | The product of the tool shop: the device that forms the sheet metal part in a press |
| Progressive die | A tool in which the strip moves through several stations, one per press stroke |
| Station | One position in the tool where an operation is done |
| Strip layout | The plan of how the part is made step by step along the strip |
| Tryout | Testing the finished tool in a press; each round of test and correction is a loop |
| Regrind | Sharpening the cutting edges after a number of strokes |
| Springback | The elastic return of a bend after forming; larger for high-strength steel |
| Provenance | Where a value came from |
| Facet | A filter with counts beside a search result |
| Gower's coefficient | A similarity measure for mixed data with missing values |
| Case-based reasoning | Solving a new problem from the most similar earlier cases |
| Coverage | The share of the comparison that could be made |
| Profile | The vocabulary of one industry: document types, operations, problems, attributes |

Sources for all quotes and methods are in [RESEARCH.md](RESEARCH.md).
