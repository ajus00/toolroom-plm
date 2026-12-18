# Toolroom PLM: research basis

Every design decision in the program is tied to a published finding, a standard or a named engineering source. This document lists them, says what each one is used for, and is open about what is *not* backed by evidence yet.

All sources below were checked against the publisher's page or the document itself on 18 December 2026. Where a number is quoted, it is the number in the source.

## 1. The problem, in the words of the industry

Two interview studies at Swedish stamping tool makers describe the situation the program is built for.

**Jonsson, Stolt and Elgh (2020)** interviewed 14 employees at six companies.

| Finding | Quote or number |
|---|---|
| No data management | None of the six companies used a PDM system or design automation for their tools |
| Little simulation | "Only 2 of 6 companies use forming simulations on a regular basis" |
| Knowledge sits in people | Information about previous projects is "only available in the minds of the designers involved" |
| Quotations rarely become orders | In a quotation chain "the hit rate can be as low as 2-5 %"; 15 to 20 % when quoting to companies with their own products |
| Where the time goes | Design 16 %, manufacturing 58 %, assembly and testing 17 % (averages) |
| Where the money goes | Design 16 %, material 30 %, manufacturing including assembly 57 % (averages) |
| Test loops | "from 1-6" loops per project, mostly leading to design changes |
| What a loop costs | "an extra test loop can cost the entire profit margin of a project" |
| What companies want | test feedback used for "systematically formalizing and storing the knowledge to be used in coming tooling projects" |
| What research should deliver | support systems that give designers the right information, in the right format, at the right time |

**Jonsson, Stolt and Elgh (2021)** interviewed 8 tool designers at five companies about how they reuse earlier designs.

| Finding | Quote |
|---|---|
| Reuse needs awareness | "if the designer is not aware that a tool that could be interesting exists, reuse is not going to happen" |
| Finding depends on memory | it depends on "the particular tool designer's ability to recall and find the information" |
| Files are in folders | CAD files are kept "on a network drive with folders structures for customer or product" |
| Finding is slow | finding a tool "can be difficult and time consuming" |
| Only proven tools are reused | designers "only want to reuse information and knowledge from tools with good performance and low maintenance" |
| Pictures help | "visual representations of the tool with pictures was found to quickly allow the designers to evaluate if it was the correct tool" |
| What research should deliver | "methods to efficiently record and structure design information to enable search" and "methods and interfaces to facilitate finding and reusing" |

Two wider sources explain why the usual answer, a PDM or PLM system, does not reach these companies.

- **Waldenmeyer and Hartman (2013)**: PDM systems "can be difficult and costly to install and implement" for small firms; dedicated IT staff "especially in companies with fewer than 50 people, are difficult to find"; many firms wrote their own system, often in Microsoft Access.
- **Koomen (2018)**: "Commercial PLM systems seem to be developed for reference process models, derived from large enterprises. These reference models often do not fit SMEs."

And one survey shows what unmanaged data costs in engineering time.

- **Tech-Clarity (Boucher)**, survey of over 220 manufacturers: engineers "waste a third of their time on non-value-added work"; the breakdown names searching for information (23 %) and recreating data that could not be found (15 %); "29 % of their time is spent working with outdated information".

## 2. From wish to function

| # | What the companies need | Source | What the program does |
|---|---|---|---|
| 1 | Find earlier tools without relying on one person's memory | Jonsson et al. 2021 | One search over tools, parts, files and lessons; similar tools on every record |
| 2 | Know that a similar tool exists at all | Jonsson et al. 2021 | The similar-tools list appears unasked on each tool and in the new-inquiry assistant |
| 3 | Know whether the earlier tool worked well | Jonsson et al. 2021 | Performance score beside every similar tool, built from tryout loops, breakdowns, repairs and downtime |
| 4 | Recognise a tool at a glance | Jonsson et al. 2021 | Pictures of part models and first pages everywhere; 3D view of STEP models |
| 5 | Keep test knowledge for coming projects | Jonsson et al. 2020 | Tryout log per loop (problem, cause, action, solved); lessons collected from it automatically; Knowledge page |
| 6 | Fewer test loops | Jonsson et al. 2020 | Lessons by material and operation before design starts; tryout loops of similar tools; design review checklist; feasibility and FEM checks |
| 7 | Quote fast and on a sound base at low hit rates | Jonsson et al. 2020 | New-inquiry assistant: features from the STEP file, similar tools with real cost and hours, estimates with range; lost quotations kept as cases; hit rate and lost reasons |
| 8 | The right information at the right time | Jonsson et al. 2020 | One record per tool with its files grouped by lifecycle phase; completeness per phase |
| 9 | A system without purchase, installation or IT staff | Waldenmeyer and Hartman 2013; Koomen 2018 | One file or one web page; free; no server; adapts to the folders that exist |
| 10 | Less searching, no work on outdated data | Tech-Clarity | Search; revision chains; duplicate and "final_final" findings; model against document check |
| 11 | Maintenance on the base of records | Ulrich 2013 | Maintenance log with stroke counter, downtime and regrind due dates |
| 12 | Numbers that can be trusted | Menon et al. 2026 | Every classification shows its evidence, every value its source file, every score its rules |
| 13 | Customer data stays in the house | Kleppmann et al. 2019 | Local-first: nothing is uploaded, no account, backup as plain files |

## 3. What to index by

The request behind this program was that tools should be findable not only by part number but by features, functions and other aspects. The choice of aspects rests on the following.

| Aspect | Why | Source |
|---|---|---|
| **Part** (customer, part number, material, thickness, size) | The folders are already organised "for customer or product"; this is the entry designers use today | Jonsson et al. 2021 |
| **Feature** (bends, holes, smallest hole, drawn shape) | Engineers look for earlier parts by shape and features, not only by name; feature vectors are one of the established ways to make shape searchable. High component complexity is a common trigger for reuse | Iyer et al. 2005; Jonsson et al. 2021 |
| **Function** (the operations the tool performs) | A fixed vocabulary of functions makes designs comparable across people and years. For a die, the functions are the manufacturing operations, and the standard vocabulary for those is DIN 8580 with DIN 8582 to 8588 | Hirtz et al. 2002; DIN 8580 |
| **Problem** (springback, burr, crack and 19 more) | A case in case-based reasoning is a problem with its solution. Tryout feedback is the knowledge companies say they lose | Aamodt and Plaza 1994; Jonsson et al. 2020 |
| **Performance** (tryout loops, breakdowns, downtime) | Only tools that performed well are worth reusing | Jonsson et al. 2021 |
| **Situation** (lifecycle phase, tool type, press, year, document type) | Narrows a result to what is relevant now | faceted search: Yee et al. 2003 |

All aspects are offered as facets with counts, because a user who does not know the vocabulary can still narrow a result by clicking (Yee et al. 2003).

## 4. Methods and why they were chosen

| Part of the program | Method | Why this one | Source |
|---|---|---|---|
| Classification of files | Additive evidence score over name, folder, content, table shape and geometry | A small company has no labelled data to train on; the engineer must see the reason | design decision; the trust argument follows the use of explanations in Menon et al. 2026 |
| Ranking of search results | BM25 with field weights | Robust standard without training | Robertson and Zaragoza 2009 |
| Narrowing of results | Facets with counts | Works without knowing the vocabulary | Yee et al. 2003 |
| Similarity of tools | Gower's coefficient | Handles numbers, categories and sets together and tolerates missing values | Gower 1971 |
| Estimates | Similarity-weighted median of the nearest cases, shown with range and cases | Case-based reasoning; analogy-based estimation is an established family of techniques | Aamodt and Plaza 1994; Niazi et al. 2006 |
| Difficulty, similarity, performance | Three scores per tool | The three modules of the knowledge reuse framework | Menon et al. 2026 |
| Operation vocabulary | Groups cutting, bending, drawing, forming, joining | Standard classification of manufacturing processes | DIN 8580 |
| Cutting force, clearance, press selection, deep drawing | Handbook formulas | Standard references | Schuler 1998; Kalpakjian and Schmid |
| Flat length of a bend | Correction factor k | Standard | DIN 6935 |
| Storage and privacy | Local-first, no server | Ownership of data; no IT effort | Kleppmann et al. 2019 |

## 5. Comparison with commercial tool-shop software

We compared the functions above with the public product descriptions of two systems made for tool and mould makers, read on 18 December 2026. This is a comparison with what the vendors describe on their websites. It is not a test of the products, and a function that is not described may still exist.

| | Tebis ProLeiS | IKOffice MoldManager | Toolroom PLM |
|---|---|---|---|
| Main purpose | Planning, control and evaluation of die manufacturing (MES) | ERP for tool and mould making | Knowledge and lifecycle record of each tool |
| Capacity planning and scheduling | yes | yes | no |
| Time recording | not described | yes | no |
| Tool costing with comparison to similar tools | not described | yes ("Similarity Comparisons and Calculation Assistants") | yes, with the compared attributes and the cases shown |
| Tool maintenance | not described | yes | yes |
| Document storage with tagging | not described | yes ("File Storage and Automatic Tagging") | yes |
| Fills itself from existing unsorted project folders | not described | not described | yes |
| Shows the evidence for each classification and the source file of each value | not described | not described | yes |
| Search by features measured in the part model | not described | not described | yes |
| Tryout issues collected as searchable lessons | not described (records quality faults) | not described | yes |
| Search across English, Swedish and German trade terms | not described | not described | yes |
| Runs as one web page or one file, without a server | not described | not described | yes |

What follows from this:

- The commercial systems are stronger where a company needs to **plan and control production**: capacity, schedules, time recording, machine connection, invoicing. Toolroom PLM does none of that and is not meant to replace them.
- The functions we did not find described are the ones that answer the interview findings: a system that **starts from the folders that exist**, that **explains** what it concluded, and that makes **earlier tools and their problems findable** by what the part looks like and what went wrong.

General PDM and PLM systems manage files that are checked in through a CAD system and follow processes of larger companies (Koomen 2018). They were not compared function by function.

## 6. What is not yet backed by evidence

- **No field evaluation.** The program has been tested on an invented demo company only. Whether the classification rules reach a useful hit rate on a real shared drive, and how much review work the first scan leaves, is not known yet.
- **The point values of the difficulty and performance scores are defaults**, chosen as rules of thumb. They are not fitted to data. The framework paper (Menon et al. 2026) uses trained models on a synthetic data set; fitted models for a company need that company's history.
- **The similarity weights are defaults.**
- **The time savings** quoted from the Tech-Clarity survey describe the problem in general engineering work. They are not a measured effect of this program.
- **The comparison in section 5** is with public product descriptions of two products on one day.

A study at the partner companies of the research project would be the natural next step: scan a real archive, measure the share of files classified correctly without help, and ask designers whether the similar tools listed are the ones they would have thought of.

## 7. References

Aamodt, A., Plaza, E. (1994). Case-based reasoning: foundational issues, methodological variations, and system approaches. *AI Communications* 7(1), 39–59. <https://doi.org/10.3233/AIC-1994-7104>

Boucher, M. (Tech-Clarity). *How-to reduce non-value-added work in engineering.* Survey of over 220 manufacturers; e-book distributed by SOLIDWORKS in 2021. <https://www.solidworks.com/sites/default/files/2021-05/Tech-Clarity-ebook-NVA.pdf>

DIN 6935:2011. Cold bending of flat rolled steel.

DIN 8580:2003. Manufacturing processes: terms and definitions, division. With DIN 8582 to 8588 for the forming and cutting groups.

Gower, J. C. (1971). A general coefficient of similarity and some of its properties. *Biometrics* 27(4), 857–871. <https://doi.org/10.2307/2528823>

Hirtz, J., Stone, R. B., McAdams, D. A., Szykman, S., Wood, K. L. (2002). A functional basis for engineering design: reconciling and evolving previous efforts. *Research in Engineering Design* 13, 65–82. <https://www.nist.gov/publications/functional-basis-engineering-design-reconciling-and-evolving-previous-efforts>

Iyer, N., Jayanti, S., Lou, K., Kalyanaraman, Y., Ramani, K. (2005). Three-dimensional shape searching: state-of-the-art review and future trends. *Computer-Aided Design* 37(5), 509–530. <https://doi.org/10.1016/j.cad.2004.07.002>

Jonsson, C.-J., Stolt, R., Elgh, F. (2020). Stamping tools for sheet metal forming: current state and future research directions. *Advances in Transdisciplinary Engineering* 13, IOS Press. <https://doi.org/10.3233/ATDE200087>

Jonsson, C.-J., Stolt, R., Elgh, F. (2021). Design knowledge reuse in design of progressive stamping tools: a qualitative study. *Proceedings of the Design Society* 1 (ICED21), 1053–1062. <https://doi.org/10.1017/pds.2021.105>

Kalpakjian, S., Schmid, S. R. *Manufacturing Engineering and Technology.* Pearson. Chapter 16, sheet-metal forming processes and equipment.

Kleppmann, M., Wiggins, A., van Hardenberg, P., McGranaghan, M. (2019). Local-first software: you own your data, in spite of the cloud. *Proc. Onward! 2019*, 154–178. <https://doi.org/10.1145/3359591.3359737>

Koomen, B. (2018). PLM in SME, what are we missing? An alternative view on PLM implementation for SME. In: *Product Lifecycle Management to Support Industry 4.0*, IFIP AICT 540, Springer. <https://doi.org/10.1007/978-3-030-01614-2_62>

Menon, A. S., Stolt, R., Elgh, F., Jonsson, K.-J. (2026). A framework for knowledge reuse in sheet metal forming tooling design: from tacit expertise to data-driven decision. *Metals* 16(9), 1043. <https://doi.org/10.3390/met16091043>

Niazi, A., Dai, J. S., Balabani, S., Seneviratne, L. (2006). Product cost estimation: technique classification and methodology review. *Journal of Manufacturing Science and Engineering* 128(2), 563–575. <https://doi.org/10.1115/1.2137750>

Robertson, S., Zaragoza, H. (2009). The probabilistic relevance framework: BM25 and beyond. *Foundations and Trends in Information Retrieval* 3(4), 333–389. <https://doi.org/10.1561/1500000019>

Schuler GmbH (1998). *Metal Forming Handbook.* Springer. <https://doi.org/10.1007/978-3-642-58857-0>

Suchy, I. (2006). *Handbook of Die Design*, 2nd edition. McGraw-Hill.

Ulrich, T. (2013). Establishing a die preventive maintenance program, part I. *The Fabricator*, 1 November 2013. <https://www.thefabricator.com/thefabricator/article/bending/establishing-a-die-preventive-maintenance-program-part-i>

Waldenmeyer, K., Hartman, N. (2013). Small and medium enterprises: their views of product data management tools. *Journal of Technology Studies* 39(1). <https://doi.org/10.21061/jots.v39i1.a.1>

Yee, K.-P., Swearingen, K., Li, K., Hearst, M. (2003). Faceted metadata for image search and browsing. *Proc. CHI 2003*, 401–408. <https://doi.org/10.1145/642611.642681>

Product descriptions read for section 5: Tebis ProLeiS, <https://www.tebis.com/en/software/mes-software/about-mes-proleis>; IKOffice MoldManager, <https://www.ikoffice.de/cms/en/moldmanager>.
