/* ===== Data: sheet materials, tool steels, coatings, references ===== */
var DATA = (function () {
  // src: 'm' = measured values from one study (same method, transverse direction),
  //      's' = typical values inside the standard / datasheet range (mid-range), TFS estimated.
  // Ag: engineering uniform elongation (fraction), A: total elongation A80 (%), TFS: true fracture strain.
  const M = [
    { id: 'dc04', name: 'DC04 mild steel', fam: 'Mild', std: 'EN 10130 DC04 / VDA CR4', YS: 180, UTS: 310, Ag: 0.22, A: 42, TFS: 1.25, HV: 95, C: 0.020, alpha: 0.7, t: [0.5, 3], src: 's', ref: ['vda'], note: 'Reference grade. Spec: Rp0.2 140–210, Rm 270–350 MPa, A80 ≥ 38 %.' },
    { id: 'hc340la', name: 'HC340LA HSLA', fam: 'HSLA', std: 'EN 10268 HC340LA / VDA CR340LA', YS: 380, UTS: 460, Ag: 0.15, A: 26, TFS: 1.0, HV: 145, C: 0.016, alpha: 0.6, t: [0.6, 3], src: 's', ref: ['vda'], note: 'Micro-alloyed. Spec: Rp0.2 340–420, Rm 410–510 MPa, A80 ≥ 21 %.' },
    { id: 'dp600', name: 'DP600', fam: 'DP', std: 'VDA 239-100 CR330Y590T-DP', YS: 380, UTS: 630, Ag: 0.15, A: 24, TFS: 0.65, HV: 195, C: 0.014, alpha: 0.5, t: [0.6, 2.5], src: 's', ref: ['vda', 'voeDP'], note: 'Spec: Rp0.2 330–430, Rm 590–700 MPa, A80 ≥ 20 %, n ≥ 0.14.' },
    { id: 'dp780', name: 'DP780', fam: 'DP', std: 'VDA 239-100 CR440Y780T-DP', YS: 513, UTS: 823, Ag: 0.142, A: 19.9, TFS: 0.48, HV: 255, C: 0.013, alpha: 0.5, t: [0.7, 2.3], src: 'm', ref: ['frometa'], note: 'Measured: 1.5 mm, transverse. HER 34 ± 3 %.' },
    { id: 'trip780', name: 'TRIP780', fam: 'TRIP', std: 'VDA 239-100 CR450Y780T-TR', YS: 542, UTS: 851, Ag: 0.207, A: 25.8, TFS: 0.49, HV: 265, C: 0.012, alpha: 0.5, t: [0.7, 2.0], src: 'm', ref: ['frometa'], note: 'Measured: 1.6 mm, transverse. HER 23 ± 3 %: low edge stretchability.' },
    { id: 'cp800', name: 'CP800', fam: 'CP', std: 'VDA 239-100 CR570Y780T-CP', YS: 680, UTS: 830, Ag: 0.08, A: 13, TFS: 0.80, HV: 260, C: 0.011, alpha: 0.45, t: [0.8, 2.5], src: 's', ref: ['vda', 'voeCP'], note: 'Spec: Rp0.2 570–720, Rm 780–920 MPa, A80 ≥ 10 %. High local formability (TFS estimated).' },
    { id: 'dp980', name: 'DP980', fam: 'DP', std: 'VDA 239-100 CR700Y980T-DP', YS: 816, UTS: 1055, Ag: 0.0654, A: 9.7, TFS: 0.57, HV: 330, C: 0.012, alpha: 0.5, t: [0.8, 2.0], src: 'm', ref: ['frometa'], note: 'Measured: 1.35 mm, transverse. HER 38 ± 1 %.' },
    { id: 'dh1000', name: 'DH1000', fam: 'DH', std: 'VDA 239-100 CR700Y980T-DH', YS: 760, UTS: 1030, Ag: 0.10, A: 15, TFS: 0.55, HV: 320, C: 0.012, alpha: 0.5, t: [0.8, 2.0], src: 's', ref: ['vda', 'voeDH'], note: 'Dual phase, high ductility. Spec: Rp0.2 700–850, Rm 980–1180 MPa, A80 ≥ 13 %.' },
    { id: 'cp1000', name: 'CP1000', fam: 'CP', std: 'VDA 239-100 CR780Y980T-CP', YS: 870, UTS: 1040, Ag: 0.06, A: 9, TFS: 0.70, HV: 325, C: 0.010, alpha: 0.4, t: [0.8, 2.3], src: 's', ref: ['vda', 'voeCP', 'ssab'], note: 'Spec: Rp0.2 780–950, Rm 980–1140 MPa, A80 ≥ 6 %. TFS estimated.' },
    { id: 'dp1180', name: 'DP1180 (3rd gen)', fam: '3rd gen', std: '3rd-generation DP 1180', YS: 895, UTS: 1212, Ag: 0.105, A: 14.3, TFS: 0.49, HV: 375, C: 0.011, alpha: 0.45, t: [0.8, 2.0], src: 'm', ref: ['frometa'], note: 'Measured: 1.2 mm, transverse. HER 32 ± 1 %.' },
    { id: 'tbf1180', name: 'TBF1180', fam: '3rd gen', std: 'TRIP-aided bainitic ferrite 1180', YS: 987, UTS: 1216, Ag: 0.092, A: 12.6, TFS: 0.55, HV: 380, C: 0.010, alpha: 0.45, t: [0.8, 2.0], src: 'm', ref: ['frometa'], note: 'Measured: 1.4 mm, transverse. HER 28 ± 2 %.' },
    { id: 'qp1180', name: 'Q&P1180', fam: '3rd gen', std: 'Quenching & partitioning 1180', YS: 1034, UTS: 1191, Ag: 0.092, A: 13.1, TFS: 0.63, HV: 375, C: 0.010, alpha: 0.45, t: [0.8, 2.0], src: 'm', ref: ['frometa'], note: 'Measured: 1.5 mm, transverse. HER 41 ± 4 %: best edge stretchability in its class.' },
    { id: 'ms1500', name: 'MS1500', fam: 'MS', std: 'VDA 239-100 CR1220Y1500T-MS', YS: 1300, UTS: 1580, Ag: 0.035, A: 5, TFS: 0.55, HV: 480, C: 0.008, alpha: 0.3, t: [0.7, 2.0], src: 's', ref: ['vda', 'uddeholm'], note: 'Spec: Rp0.2 1220–1520, Rm 1500–1750 MPa, A80 ≥ 3 %. TFS estimated.' },
    { id: 'phs1500', name: 'PHS1500 (22MnB5, hardened)', fam: 'PHS', std: 'Press-hardened 22MnB5', YS: 1150, UTS: 1550, Ag: 0.05, A: 6.5, TFS: 0.50, HV: 480, C: 0.008, alpha: 0.3, t: [0.8, 2.5], src: 's', ref: ['nothhaft', 'phs'], note: 'Typical after press hardening (≥ 470 HV). Usually AlSi-coated: abrasive Fe-Al layer.' },
    { id: 'phs2000', name: 'PHS2000', fam: 'PHS', std: 'Press-hardened 34MnB5-type', YS: 1400, UTS: 1950, Ag: 0.045, A: 6, TFS: 0.40, HV: 590, C: 0.007, alpha: 0.3, t: [0.8, 2.0], src: 's', ref: ['phs'], note: 'Typical values, TFS estimated. Highest tool loads in this library.' },
    { id: 's355mc', name: 'S355MC (hot rolled)', fam: 'HR', std: 'EN 10149-2 S355MC', YS: 420, UTS: 490, Ag: 0.15, A: 26, TFS: 1.0, HV: 155, C: 0.016, alpha: 0.6, t: [1.5, 8], src: 's', ref: ['en10149'], note: 'Spec: ReH ≥ 355, Rm 430–550 MPa.' },
    { id: 'cpw800', name: 'HR CP800 (CP-W 800)', fam: 'HR', std: 'VDA 239-100 HR660Y760T-CP', YS: 720, UTS: 830, Ag: 0.08, A: 14, TFS: 0.85, HV: 260, C: 0.011, alpha: 0.45, t: [1.5, 5], src: 's', ref: ['vda', 'voeCP'], note: 'Chassis grade. Spec: Rp0.2 660–820, Rm 760–960 MPa, A80 ≥ 10 %.' },
    { id: 's700mc', name: 'S700MC (hot rolled)', fam: 'HR', std: 'EN 10149-2 S700MC', YS: 760, UTS: 840, Ag: 0.07, A: 14, TFS: 0.85, HV: 265, C: 0.011, alpha: 0.45, t: [2, 10], src: 's', ref: ['en10149', 'uddeholm'], note: 'Spec: ReH ≥ 700, Rm 750–950 MPa. TFS estimated.' },
    { id: 's960mc', name: 'S960MC (hot rolled)', fam: 'HR', std: 'EN 10149-2 S960MC', YS: 1010, UTS: 1080, Ag: 0.04, A: 9, TFS: 0.70, HV: 340, C: 0.010, alpha: 0.35, t: [2, 8], src: 's', ref: ['en10149'], note: 'Spec: ReH ≥ 960, Rm 980–1250 MPa. TFS estimated.' }
  ];
  // Tool materials: typical values, approximate (producer datasheets / literature ranges)
  // Rc: compressive yield strength Rc0.2 (MPa); KIC (MPa√m); a: largest carbide / defect size (µm); dKth: fatigue threshold (MPa√m)
  const TOOLS = [
    { id: 'd2', name: 'D2 / 1.2379 (ingot 12 % Cr)', HRC: 60, HV: 700, Rc: 2150, KIC: 22, a: 25, dKth: 4, E: 210000, nu: 0.3, wear: 4, tough: 2, note: 'Coarse carbide stringers start fatigue cracks: chipping with AHSS. Rc0.2 2150 MPa at 60 HRC (Uddeholm Sverker 21 datasheet).' },
    { id: 'esr8', name: 'ESR 8 % Cr, tough (Caldie type)', HRC: 61, HV: 720, Rc: 2350, KIC: 28, a: 8, dKth: 4.5, E: 210000, nu: 0.3, wear: 3, tough: 5, note: 'Few, small carbides: best against chipping and cracking; recommended where chipping dominates.' },
    { id: 'pm4e', name: 'PM 3.7 % V (Vanadis 4 Extra type)', HRC: 62, HV: 750, Rc: 2800, KIC: 26, a: 3, dKth: 4.5, E: 206000, nu: 0.3, wear: 4, tough: 4, note: 'Fine vanadium carbides: combined wear and chipping resistance for AHSS.' },
    { id: 'pm8v', name: 'PM high-V (Vanadis 8 / CPM 10V type)', HRC: 63, HV: 780, Rc: 3000, KIC: 18, a: 4, dKth: 4, E: 210000, nu: 0.3, wear: 5, tough: 3, note: 'Highest abrasive wear resistance; for long runs, simple geometry.' },
    { id: 'pmhss', name: 'PM HSS M3:2 (ASP 2023 type)', HRC: 64, HV: 820, Rc: 3300, KIC: 20, a: 3, dKth: 4, E: 230000, nu: 0.3, wear: 4, tough: 3, note: 'High compressive strength: thin piercing punches, d/t ≈ 1.' },
    { id: 'wc', name: 'Carbide 15–20 % Co (WC-Co)', HRC: 0, HV: 1200, Rc: 4200, KIC: 15, a: 15, dKth: 6, E: 540000, nu: 0.22, wear: 5, tough: 1, note: 'Very stiff and wear resistant; brittle under shock (snap-through), needs rigid presses and guides.' }
  ];
  // Coatings: HV, thickness (µm), kRel = Archard coefficient relative to uncoated (estimate), muF friction factor
  const COATS = [
    { id: 'none', name: 'Uncoated, polished (Ra ≤ 0.2 µm)', HV: 0, th: 0, kRel: 1, muF: 1, note: 'Baseline.' },
    { id: 'tin', name: 'PVD TiN', HV: 2300, th: 3, kRel: 0.5, muF: 1, note: 'General purpose; moderate galling resistance.' },
    { id: 'ticn', name: 'PVD TiCN', HV: 3000, th: 3, kRel: 0.35, muF: 0.95, note: 'Harder than TiN; brittle at high edge loads.' },
    { id: 'tialn', name: 'PVD TiAlN multilayer', HV: 3300, th: 3, kRel: 0.3, muF: 0.95, note: 'No galling after 200 000 parts of CR800T-DP in Uddeholm trials; multilayer beat CVD TiCN under fatigue.' },
    { id: 'alcrn', name: 'PVD AlCrN', HV: 3200, th: 3, kRel: 0.3, muF: 0.9, note: 'Good adhesion resistance, also with zinc-coated sheet.' },
    { id: 'crn', name: 'PVD CrN', HV: 1900, th: 4, kRel: 0.5, muF: 0.85, note: 'Low zinc pick-up; tougher, softer coating.' },
    { id: 'cvd', name: 'CVD TiC/TiN', HV: 3000, th: 8, kRel: 0.25, muF: 0.95, note: 'Thick and wear resistant; requires re-hardening (distortion risk).' },
    { id: 'td', name: 'TD vanadium carbide (VC)', HV: 3200, th: 8, kRel: 0.2, muF: 0.9, note: 'Excellent galling and abrasion resistance; high-temperature process.' },
    { id: 'duplex', name: 'Duplex: plasma nitrided + PVD', HV: 3000, th: 3, kRel: 0.3, muF: 0.95, note: 'Supports the coating against plastic deformation; recommended for MS sheet when coating at all.' }
  ];
  const LUB = [
    { id: 'dry', name: 'Dry', mu: 0.18, kF: 3 },
    { id: 'oil', name: 'Mill oil (light)', mu: 0.10, kF: 1 },
    { id: 'lub', name: 'Stamping lubricant', mu: 0.07, kF: 0.6 }
  ];
  const REFS = {
    vda: { t: 'VDA 239-100 (2016). Sheet steel for cold forming. Verband der Automobilindustrie.', u: 'https://www.vda.de' },
    voeDP: { t: 'voestalpine. Dual-phase steels data sheet (VDA 239-100 ranges).', u: 'https://www.voestalpine.com/stahl/en/content/download/4523/file/Data-sheet-dual-phase-steels-voestalpine-EN-030225.pdf' },
    voeCP: { t: 'voestalpine. Complex-phase steels data sheet (VDA 239-100 ranges).', u: 'https://voestalpine.com/stahl/en/content/download/4522/file/Data-sheet-complex-phase-Steels-voestalpine-EN-080125.pdf' },
    voeDH: { t: 'voestalpine. Dual-phase high-ductility steels data sheet.', u: 'https://www.voestalpine.com/ultralights/content/download/23613/file/Dual-phase-high-ductility-steels-voestalpine-EN-12062019.pdf' },
    ssab: { t: 'SSAB. Docol 1000CP data (Rp0.2 780–950, Rm 980–1140 MPa).', u: 'https://www.ssab.com/en/brands-and-products/docol/automotive-steel-grades/complex-phase-steel/1000cp' },
    frometa: { t: 'Frómeta D., Lara A., Grifé L., et al. (2021). Fracture resistance of advanced high-strength steel sheets for automotive applications. Metall. Mater. Trans. A 52, 840–856.', u: 'https://doi.org/10.1007/s11661-020-06119-y' },
    en10149: { t: 'EN 10149-2. Hot rolled flat products made of high yield strength steels for cold forming: thermomechanically rolled steels.', u: '' },
    phs: { t: 'Press-hardened 22MnB5: Rm ≈ 1500 MPa, ≥ 470 HV after hardening (summary in BTU Cottbus project report).', u: 'https://www-docs.b-tu.de/fg-hybride-fertigung/public/EinblickVirtDil.pdf' },
    nothhaft: { t: 'Nothhaft K., Suh J., Golle M., Picas I., Casellas D., Volk W. (2012). Shear cutting of press hardened steel: influence of punch chamfer on process forces, tool stresses and sheared edge qualities. Prod. Eng. Res. Devel. 6, 413–420.', u: 'https://doi.org/10.1007/s11740-012-0404-8' },
    uddeholm: { t: 'Uddeholm (2024). Tooling solutions for advanced high strength steels. Technical brochure.', u: 'https://www.uddeholm.com/app/uploads/sites/239/2024/06/Tech-Uddeholm-Tooling-solutions-AHSS-EN-2.pdf' },
    sverker: { t: 'Uddeholm Sverker 21 (D2 type) datasheet: Rc0.2 ≈ 2150 MPa at 60 HRC, 2200 MPa at 62 HRC.', u: 'https://uddeholm.com/app/uploads/sites/247/2024/09/Tech-Uddeholm-Sverker-21-EN.pdf' },
    casellas: { t: 'Casellas D. et al. Fracture mechanisms of cold-work tool steels; KIc of tool steels 12–35 MPa√m, finer carbide spacing in PM steels.', u: 'https://core.ac.uk/download/81581439.pdf' },
    mussa: { t: 'Mussa A., Krakhmalev P., Şelte A., Bergström J. (2020). Development of a new PM tool steel for optimization of cold working of AHSS. Metals 10, 1326.', u: 'https://doi.org/10.3390/met10101326' },
    mori: { t: 'Mori K. (2020). Review of shearing processes of high strength steel sheets. J. Manuf. Mater. Process. 4(2), 54.', u: 'https://doi.org/10.3390/jmmp4020054' },
    levy: { t: 'Levy B.S., Van Tyne C.J. (2012). Review of the shearing process for sheet steels and its effect on sheared-edge stretching. J. Mater. Eng. Perform. 21, 1205–1213.', u: 'https://doi.org/10.1007/s11665-011-9997-x' },
    fab: { t: 'The Fabricator. Optimal tooling approaches for punching AHSS (Auto/Steel Partnership and Dayton Progress progressive-die trials, DP780/DP980, > 300 000 hits).', u: 'https://www.thefabricator.com/thefabricator/article/bending/optimal-tooling-approaches-for-punching-ahss' },
    ulintz: { t: 'Ulintz P. (2014). Cutting and punching advanced high-strength steels. MetalForming, April 2014, p. 58.', u: 'https://metalformingmagazine.com/public/images/2014/04/digital/files/basic-html/page58.html' },
    ahss: { t: 'WorldAutoSteel. AHSS Application Guidelines: cutting, blanking, shearing and trimming.', u: 'https://ahssinsights.org/tag/blanking' },
    fabrd: { t: 'The Fabricator. R&D update: blanking and edge fracture in flanging of AHSS, part II (start with 10–20 % clearance for AHSS).', u: 'https://www.thefabricator.com/article/stamping/r-d-update-blanking-and-edge-fracture-in-flanging-of-ahss-part-ii' },
    pu: { t: 'Pu C., Zhou D., Makrygiannis P., Wu W., et al. (2018). A comprehensive study of hole punching force for AHSS. SAE Technical Paper 2018-01-0802.', u: 'https://doi.org/10.4271/2018-01-0802' },
    nakamura: { t: 'Nakamura N., Mori K., Okada H., Abe Y. (2021). Punching test for estimating tensile strength and total elongation of steel sheets. Int. J. Adv. Manuf. Technol.', u: 'https://doi.org/10.1007/s00170-021-06898-7' },
    hambli: { t: 'Hambli R. (2001). Blanking tool wear modeling using the finite element method. Int. J. Mach. Tools Manuf. 41(12), 1815–1829.', u: '' },
    falconnet: { t: 'Falconnet E., Makich H., Chambert J., Monteil G., Picart P. (2012). Numerical and experimental analyses of punch wear in the blanking of copper alloy thin sheet. Wear 296, 598–606.', u: 'https://hal.science/hal-02300235' },
    archard: { t: 'Archard J.F. (1953). Contact and rubbing of flat surfaces. J. Appl. Phys. 24, 981–988.', u: '' },
    bonet: { t: 'Bonet J., Burton A.J. (1998). A simple average nodal pressure tetrahedral element for incompressible and nearly incompressible dynamic explicit applications. Commun. Numer. Methods Eng. 14, 437–449.', u: '' },
    cl: { t: 'Cockcroft M.G., Latham D.J. (1968). Ductility and the workability of metals. J. Inst. Metals 96, 33–39.', u: '' },
    rt: { t: 'Rice J.R., Tracey D.M. (1969). On the ductile enlargement of voids in triaxial stress fields. J. Mech. Phys. Solids 17, 201–217.', u: '' },
    jc: { t: 'Johnson G.R., Cook W.H. (1983). A constitutive model and data for metals subjected to large strains, high strain rates and high temperatures. Proc. 7th Int. Symp. Ballistics, 541–547.', u: '' },
    kitagawa: { t: 'Kitagawa H., Takahashi S. (1976). Applicability of fracture mechanics to very small cracks or the cracks in the early stage. Proc. 2nd Int. Conf. Mech. Behavior of Materials, 627–631.', u: '' }
  };
  return { M, TOOLS, COATS, LUB, REFS };
})();
