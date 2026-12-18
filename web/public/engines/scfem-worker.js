/* Runs the solver of the Shear Cutting FEM Lab (https://github.com/ajus00/shear-cutting-fem-lab)
   in the background and returns the figures a tool designer needs. The solver files in scfem/ are
   unchanged copies; this file only calls them. */
importScripts('scfem/solver.js', 'scfem/data.js', 'scfem/models.js', 'scfem/pyshim.js');

self.onmessage = function (ev) {
  var id = ev.data.id, cmd = ev.data.cmd, input = ev.data.input || {};
  try {
    if (cmd === 'data') {
      var d = JSON.parse(SCFEM_PY.data());
      var pick = function (a) { return a.map(function (x) { return { id: x.id, name: x.name, UTS: x.UTS }; }); };
      self.postMessage({ id: id, ok: true, out: { M: pick(d.M), TOOLS: pick(d.TOOLS), COATS: pick(d.COATS), LUB: pick(d.LUB) } });
      return;
    }
    var state = { mat: input.mat, t: +input.t, dp: +input.dp, clr: +input.clr, tool: input.tool, coat: input.coat, lub: input.lub, qual: input.qual || 'fast', frames: 1, toolStress: true };
    var R = JSON.parse(SCFEM_PY.simulate(JSON.stringify(state)));
    if (!R.ok) { self.postMessage({ id: id, ok: false, error: R.error || 'The run did not finish.' }); return; }
    var curve = [], s = R.hist.s, F = R.hist.F, step = Math.max(1, Math.floor(s.length / 160));
    for (var i = 0; i < s.length; i += step) curve.push([+s[i].toFixed(4), Math.round(F[i])]);
    var e = R.edgeStrip, sum = R.summary || {};
    self.postMessage({ id: id, ok: true, out: {
      Fmax: R.Fmax, handbook: sum.handbook, ratio: sum.ratio, sFmax: R.sFmax, sepStroke: R.sepStroke, separated: R.separated, work: sum.work, Tmax: R.Tmax, stripEst: sum.stripEst,
      edge: e ? { rollover: e.rollover, burnish: e.burnish, fracture: e.fracture, burr: e.burr } : null,
      life: R.life ? { N: R.life.N, limiting: R.life.limiting } : null,
      checks: R.checks ? { util: R.checks.util, dmin: R.checks.dmin, sc: R.checks.sc, allow: R.checks.allow } : null,
      curve: curve, warnings: R.warnings || [], cpu: R.numerics ? R.numerics.cpu : 0, material: R.material ? R.material.name : ''
    } });
  } catch (err) {
    self.postMessage({ id: id, ok: false, error: String(err && err.message || err) });
  }
};
