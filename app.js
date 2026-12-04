(() => {
  'use strict';

  /* ============================================================
     Configuração
     ============================================================ */
  const N = 84;
  const SIZE = 100;
  const TERRAIN_H = 7.5;
  const YEAR_START = 2000;
  const YEAR_HISTORY_END = 2024;
  const YEAR_FUTURE_END = 2040;
  const HISTORY_FRACTION = 0.34;
  const FUTURE_ANNUAL_FRACTION = 0.017;
  const HISTORY_MIN_HAZARD = 0.15;
  const FUTURE_MIN_RISK = 0.08;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = window.matchMedia('(max-width: 760px)').matches;
  const TREE_N = isMobile ? 48 : 64;

  const ROAD_A = [
    {x:-0.08, y:0.16}, {x:0.16, y:0.28}, {x:0.34, y:0.31},
    {x:0.50, y:0.45}, {x:0.66, y:0.52}, {x:0.82, y:0.66}, {x:1.08, y:0.72}
  ];
  const ROAD_B = [
    {x:0.50, y:0.45}, {x:0.47, y:0.66}, {x:0.40, y:0.84}, {x:0.36, y:1.08}
  ];
  const AGRI_BLOCKS = [
    {x0:0.05, y0:0.60, x1:0.27, y1:0.93},
    {x0:0.84, y0:0.30, x1:0.97, y1:0.46},
    {x0:0.52, y0:0.80, x1:0.64, y1:0.94}
  ];
  const URBAN_BLOCKS = [
    {x0:0.70, y0:0.05, x1:0.93, y1:0.24}
  ];

  const DEFAULT_FEATURES = {
    road: [ROAD_A, ROAD_B],
    agri: AGRI_BLOCKS.map((b) => ({...b})),
    urban: URBAN_BLOCKS.map((b) => ({...b}))
  };
  const customFeatures = {road: [], agri: [], urban: []};
  const drawStack = [];

  /* ============================================================
     Utilidades
     ============================================================ */
  const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

  function hash2(x, y) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + 0x9E3779B9;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function valueNoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }

  function fbm(x, y, octaves = 4) {
    let sum = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < octaves; i++) {
      sum += amp * valueNoise(x * freq, y * freq);
      freq *= 2;
      amp *= 0.5;
    }
    return sum;
  }

  function normalizeField(field) {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < field.length; i++) {
      const v = field[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const d = (max - min) || 1;
    for (let i = 0; i < field.length; i++) field[i] = (field[i] - min) / d;
    return field;
  }

  function blurField(src, passes = 1) {
    let a = Float32Array.from(src);
    for (let p = 0; p < passes; p++) {
      const b = new Float32Array(N * N);
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          let sum = 0, weight = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx, yy = y + dy;
              if (xx < 0 || xx >= N || yy < 0 || yy >= N) continue;
              const w = (dx === 0 && dy === 0) ? 4 : 1;
              sum += a[yy * N + xx] * w;
              weight += w;
            }
          }
          b[y * N + x] = sum / weight;
        }
      }
      a = b;
    }
    return a;
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? clamp01(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function polyDist(px, py, pts) {
    let d = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      d = Math.min(d, distToSegment(px, py, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y));
    }
    return d;
  }

  function rectDist(px, py, b) {
    const dx = Math.max(b.x0 - px, 0, px - b.x1);
    const dy = Math.max(b.y0 - py, 0, py - b.y1);
    return Math.hypot(dx, dy);
  }

  function sampleField(field, u, v) {
    const x = clamp01(u) * (N - 1);
    const y = clamp01(v) * (N - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(N - 1, x0 + 1), y1 = Math.min(N - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const a = field[y0 * N + x0], b = field[y0 * N + x1];
    const c = field[y1 * N + x0], d = field[y1 * N + x1];
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
  }

  function neighborFrac(i, fieldA, fieldB = null) {
    const x = i % N, y = (i / N) | 0;
    let count = 0, total = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || xx >= N || yy < 0 || yy >= N) continue;
        const j = yy * N + xx;
        total++;
        if (fieldA[j] || (fieldB && fieldB[j])) count++;
      }
    }
    return total ? count / total : 0;
  }

  // Contágio: quanto mais a célula está cercada por área já desmatada,
  // mais rápido ela tende a ser removida. O termo quadrático faz faixas
  // finas de floresta (com muitos vizinhos abertos) perderem resiliência.
  function contagionScore(nb) {
    return 0.30 * nb + 0.90 * nb * nb;
  }

  /* ============================================================
     Campos do mundo
     ============================================================ */
  const relief = new Float32Array(N * N);
  const slope = new Float32Array(N * N);
  const road = new Float32Array(N * N);
  const agri = new Float32Array(N * N);
  const urban = new Float32Array(N * N);
  const distRoad = new Float32Array(N * N);
  const distAgri = new Float32Array(N * N);
  const distUrban = new Float32Array(N * N);
  const agriEdge = new Float32Array(N * N);
  const urbanEdge = new Float32Array(N * N);
  const branchAgri = new Float32Array(N * N);
  const branchUrban = new Float32Array(N * N);
  const bridge = new Float32Array(N * N);
  const hazard = new Float32Array(N * N);
  const risk = new Float32Array(N * N);
  const noiseCell = new Float32Array(N * N);
  const deforYear = new Int16Array(N * N);
  const projYear = new Int16Array(N * N);

  const state = {
    step: 1,
    year: YEAR_START,
    historyDone: false,
    learned: false,
    riskVisible: false,
    learnProgress: 0,
    transition: 0,
    projected: false,
    historyBuilt: false,
    layers: {road: false, agri: false, urban: false},
    source: 'example',
    drawMode: false,
    drawTool: 'road',
    drawError: null,
    busy: null,
    time: 0
  };

  function activeFeatures() {
    return state.source === 'example' ? DEFAULT_FEATURES : customFeatures;
  }

  function hasCustomFeatures() {
    return customFeatures.road.length > 0 || customFeatures.agri.length > 0 || customFeatures.urban.length > 0;
  }

  function hasLayers() {
    return state.layers.road || state.layers.agri || state.layers.urban;
  }

  function activeLayerNames() {
    const names = [];
    if (state.layers.road) names.push('Rodovia');
    if (state.layers.agri) names.push('Agricultura');
    if (state.layers.urban) names.push('Urbanização');
    return names;
  }

  // Gera corredores em espinha de peixe a partir de cada bloco de
  // agricultura/urbanização: uma espinha principal e ramos laterais.
  // O risco e a projeção usam esse campo para abrir clareiras em bloco.
  function generateBranchField(blocks, field, seedBase) {
    field.fill(0);

    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const cx = (b.x0 + b.x1) / 2;
      const cy = (b.y0 + b.y1) / 2;

      let dx = 0.5 - cx;
      let dy = 0.5 - cy;
      const dl = Math.hypot(dx, dy);
      if (dl < 0.03) {
        const a = hash2(bi * 13 + seedBase, bi * 7 + 3) * Math.PI * 2;
        dx = Math.cos(a);
        dy = Math.sin(a);
      } else {
        dx /= dl;
        dy /= dl;
      }

      // Ponto de saída na borda do bloco, na direção do interior do mapa.
      let tExit = Infinity;
      if (Math.abs(dx) > 1e-6) {
        const tx = dx > 0 ? (b.x1 - cx) / dx : (b.x0 - cx) / dx;
        if (tx >= 0) tExit = Math.min(tExit, tx);
      }
      if (Math.abs(dy) > 1e-6) {
        const ty = dy > 0 ? (b.y1 - cy) / dy : (b.y0 - cy) / dy;
        if (ty >= 0) tExit = Math.min(tExit, ty);
      }
      if (!isFinite(tExit)) tExit = 0;

      const sx = clamp01(cx + dx * (tExit + 0.015));
      const sy = clamp01(cy + dy * (tExit + 0.015));

      const seed = hash2(bi * 19 + seedBase, bi * 23 + 5);
      const spineLen = 0.22 + seed * 0.10;
      const ribCount = 4 + Math.floor(hash2(bi * 11 + seedBase, bi * 29 + 9) * 3);
      const bend = (hash2(bi * 5 + seedBase, bi * 17 + 1) - 0.5) * 0.55;

      const lines = [];
      const spine = [{x: sx, y: sy}];
      let angle = Math.atan2(dy, dx);
      for (let k = 1; k <= 5; k++) {
        angle += bend * 0.045;
        const t = spineLen * (k / 5);
        spine.push({x: sx + Math.cos(angle) * t, y: sy + Math.sin(angle) * t});
      }
      lines.push(spine);

      const px = -dy, py = dx;
      for (let k = 1; k <= ribCount; k++) {
        const t = k / (ribCount + 1);
        const base = {x: sx + dx * spineLen * t, y: sy + dy * spineLen * t};
        const side = k % 2 === 0 ? 1 : -1;
        const ribLen = 0.06 + hash2(bi * 31 + k * 7 + seedBase, k * 13 + 3) * 0.07;
        const forward = 0.35;
        let rdx = px * side + dx * forward;
        let rdy = py * side + dy * forward;
        const rl = Math.hypot(rdx, rdy) || 1;
        rdx /= rl;
        rdy /= rl;
        lines.push([base, {x: base.x + rdx * ribLen, y: base.y + rdy * ribLen}]);
      }

      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const nx = (x + 0.5) / N;
          const ny = (y + 0.5) / N;
          let inf = 0;
          for (const line of lines) {
            const d = polyDist(nx, ny, line);
            const val = Math.exp(-Math.pow(d / 0.016, 2));
            if (val > inf) inf = val;
          }
          const i = y * N + x;
          if (inf > field[i]) field[i] = inf;
        }
      }
    }
  }

  function buildBranches() {
    generateBranchField(activeFeatures().agri, branchAgri, 11);
    generateBranchField(activeFeatures().urban, branchUrban, 47);
  }

  function buildWorld() {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        noiseCell[i] = hash2(x * 3 + 17, y * 3 + 29);
      }
    }

    // Relevo: colinas suaves. Não é geografia real.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const nx = (x + 0.5) / N;
        const ny = (y + 0.5) / N;
        let v = fbm(nx * 4.6 + 2.1, ny * 4.6 + 8.4, 4);
        v = v * 0.78 + 0.22 * (1 - ny);
        relief[i] = v;
      }
    }
    normalizeField(relief);

    // Rodovias.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const nx = (x + 0.5) / N;
        const ny = (y + 0.5) / N;
        const d = Math.min(polyDist(nx, ny, ROAD_A), polyDist(nx, ny, ROAD_B));
        distRoad[i] = d;
        road[i] = Math.exp(-Math.pow(d / 0.058, 2));
      }
    }

    // Agricultura.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const nx = (x + 0.5) / N;
        const ny = (y + 0.5) / N;
        let a = 0;
        let dMin = Infinity;
        for (const b of AGRI_BLOCKS) {
          const dx = Math.max(b.x0 - nx, 0, nx - b.x1);
          const dy = Math.max(b.y0 - ny, 0, ny - b.y1);
          const d = Math.hypot(dx, dy);
          dMin = Math.min(dMin, d);
          a = Math.max(a, Math.exp(-Math.pow(d / 0.030, 2)));
        }
        distAgri[i] = dMin;
        agri[i] = a;
      }
    }

    // Urbanização.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const nx = (x + 0.5) / N;
        const ny = (y + 0.5) / N;
        let a = 0;
        let dMin = Infinity;
        for (const b of URBAN_BLOCKS) {
          const dx = Math.max(b.x0 - nx, 0, nx - b.x1);
          const dy = Math.max(b.y0 - ny, 0, ny - b.y1);
          const d = Math.hypot(dx, dy);
          dMin = Math.min(dMin, d);
          a = Math.max(a, Math.exp(-Math.pow(d / 0.026, 2)));
        }
        distUrban[i] = dMin;
        urban[i] = a;
      }
    }

    // Bordas e corredor.
    for (let i = 0; i < N * N; i++) {
      agriEdge[i] = Math.exp(-Math.pow((distAgri[i] - 0.025) / 0.04, 2)) * (1 - 0.75 * agri[i]);
      urbanEdge[i] = Math.exp(-Math.pow((distUrban[i] - 0.020) / 0.038, 2)) * (1 - 0.75 * urban[i]);
      bridge[i] = Math.exp(-Math.pow((distRoad[i] + distAgri[i]) / 0.13, 2)) * (1 - 0.8 * agri[i]);
    }

    // Campos e cidade ficam em terreno mais plano.
    for (let i = 0; i < N * N; i++) {
      if (agri[i] > 0.15) {
        relief[i] = lerp(relief[i], 0.10, Math.pow(agri[i], 1.4) * 0.95);
      }
      if (urban[i] > 0.15) {
        relief[i] = lerp(relief[i], 0.09, Math.pow(urban[i], 1.4) * 0.95);
      }
    }
    normalizeField(relief);

    // Declividade: alta = encosta; baixa = plano.
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const xm = Math.max(0, x - 1), xp = Math.min(N - 1, x + 1);
        const ym = Math.max(0, y - 1), yp = Math.min(N - 1, y + 1);
        const dx = (relief[y * N + xp] - relief[y * N + xm]) / Math.max(1, xp - xm);
        const dz = (relief[yp * N + x] - relief[ym * N + x]) / Math.max(1, yp - ym);
        slope[i] = Math.hypot(dx, dz);
      }
    }
    normalizeField(slope);

    buildBranches();
  }

  function buildHistory() {
    deforYear.fill(0);
    if (!hasLayers()) return;

    // A história nasce da combinação de pistas escolhida pelo usuário.
    // No ano 2000 tudo é floresta; a perda aparece ao longo das pistas.
    const h = new Float32Array(N * N);
    const both = state.layers.road && state.layers.agri;

    for (let i = 0; i < N * N; i++) {
      let v = 0.08 * noiseCell[i];
      if (state.layers.road) v += 0.26 * road[i];
      if (state.layers.agri) v += 0.48 * agri[i] + 0.30 * agriEdge[i];
      if (state.layers.urban) v += 0.48 * urban[i];
      // Ramos em espinha de peixe abrem corredores a partir da agricultura
      // e da cidade, que depois se alargam em blocos por contágio.
      if (state.layers.agri) v += 0.42 * branchAgri[i];
      if (state.layers.urban) v += 0.38 * branchUrban[i];
      if (both) v += 0.32 * bridge[i];
      v *= 0.50 + 0.50 * (1 - slope[i]);
      h[i] = v;
    }

    const hb = blurField(h, 2);
    normalizeField(hb);
    h.set(hb);

    let count = 0;
    for (let year = YEAR_START + 1; year <= YEAR_HISTORY_END; year++) {
      const t = (year - YEAR_START) / (YEAR_HISTORY_END - YEAR_START);
      const target = Math.round(N * N * HISTORY_FRACTION * Math.pow(t, 1.25));
      const need = target - count;
      if (need <= 0) continue;

      const candidates = [];
      for (let i = 0; i < N * N; i++) {
        if (deforYear[i]) continue;
        const nb = neighborFrac(i, deforYear);
        // O desmatamento histórico só aparece onde existe hazard suficiente
        // ou onde a floresta já está cercada por área aberta (contágio).
        if (h[i] < HISTORY_MIN_HAZARD && nb < 0.45) continue;
        const score = h[i] + contagionScore(nb) + 0.06 * noiseCell[i];
        candidates.push([i, score]);
      }
      candidates.sort((a, b) => b[1] - a[1]);
      const take = Math.min(need, candidates.length);
      for (let k = 0; k < take; k++) deforYear[candidates[k][0]] = year;
      count += take;
    }
  }

  function computeRisk() {
    risk.fill(0);
    if (!hasLayers()) return;

    const tmp = new Float32Array(N * N);
    const both = state.layers.road && state.layers.agri;

    for (let i = 0; i < N * N; i++) {
      let v = 0;

      // A borda da agricultura pesa mais que a beira da estrada.
      if (state.layers.road) v += 0.22 * road[i];
      if (state.layers.agri) v += 0.62 * agriEdge[i];

      // A borda urbana é um vetor forte de expansão.
      if (state.layers.urban) v += 0.52 * urbanEdge[i];

      // Ramos em espinha de peixe: corredores secundários que abrem
      // clareiras e depois se alargam em blocos.
      if (state.layers.agri) v += 0.55 * branchAgri[i];
      if (state.layers.urban) v += 0.50 * branchUrban[i];

      // O corredor entre rodovia e agricultura concentra risco.
      if (both) v += 0.40 * bridge[i];

      // O risco depende só das pistas ligadas; o passado já está no relevo
      // e nas bordas. Não somamos "vizinhança" para não criar risco de
      // agricultura quando a agricultura está desligada.
      v += 0.04 * noiseCell[i];

      // Contágio: floresta fina entre áreas já abertas tem mais risco,
      // porque as frentes de desmatamento tendem a se encontrar.
      const nb = neighborFrac(i, deforYear);
      v += 0.12 * nb + 0.55 * nb * nb;

      // O relevo 3D está sempre visível: encosta íngreme reduz o risco,
      // terreno plano mantém o risco das pistas selecionadas.
      v *= 0.48 + 0.52 * (1 - slope[i]);
      tmp[i] = v;
    }

    const b = blurField(tmp, 1);

    // Escala fixa (não normaliza por seleção): assim, estrada sozinha
    // aparece mais fraca que agricultura sozinha, e o corredor das duas
    // aparece mais forte.
    for (let i = 0; i < N * N; i++) {
      b[i] = clamp01(b[i] / 1.05);
    }
    risk.set(b);
  }

  function computeProjection() {
    projYear.fill(0);
    if (!hasLayers()) return;

    const annualNeed = Math.max(1, Math.round(N * N * FUTURE_ANNUAL_FRACTION));
    for (let year = YEAR_HISTORY_END + 1; year <= YEAR_FUTURE_END; year++) {
      const candidates = [];
      for (let i = 0; i < N * N; i++) {
        if (deforYear[i] || projYear[i]) continue;
        const nb = neighborFrac(i, deforYear, projYear);
        // Projeta onde há risco relevante ou onde a floresta já está
        // cercada (contágio). Isso evita clareiras isoladas, mas permite
        // que frentes próximas se encontrem mais rápido.
        if (risk[i] < FUTURE_MIN_RISK && nb < 0.45) continue;
        const branchBoost = (state.layers.agri ? 0.24 * branchAgri[i] : 0) +
          (state.layers.urban ? 0.20 * branchUrban[i] : 0);
        const score = risk[i] * 1.6 + contagionScore(nb) + branchBoost + 0.02 * noiseCell[i];
        candidates.push([i, score]);
      }
      candidates.sort((a, b) => b[1] - a[1]);
      const take = Math.min(annualNeed, candidates.length);
      for (let k = 0; k < take; k++) projYear[candidates[k][0]] = year;
    }
  }

  /* ============================================================
     Three.js
     ============================================================ */
  let renderer = null;
  let scene = null;
  let camera = null;
  let controls = null;
  let terrainGeo = null;
  let terrain = null;
  let trunkMesh = null;
  let crownMesh = null;
  let trees = [];
  let roadGroup = null;
  let fieldsGroup = null;
  let urbanGroup = null;
  const featureMaterials = [];
  let contourGroup = null;
  let slopeOverlay = null;
  let slopeCanvas = null;
  let slopeTexture = null;
  let riskPlane = null;
  let riskPlaneMat = null;
  let riskBackdrop = null;
  let riskBackdropMat = null;
  let riskTexture = null;
  let riskCanvas = null;
  let riskCtx = null;
  let riskBorder = null;
  let scanGroup = null;
  let projectionDots = null;
  let projectionDotYears = [];
  let camTween = null;
  let needsRender = true;
  let W = 0, H = 0;
  let raycaster = null;
  let pointerNDC = null;
  let drawPreviewGroup = null;
  let drawStroke = null;

  let Y_AXIS = null;

  function requestRender() {
    needsRender = true;
  }

  function heightAt(u, v) {
    return sampleField(relief, u, v) * TERRAIN_H + 0.4;
  }

  function heightAtWorld(x, z) {
    return heightAt(x / SIZE + 0.5, z / SIZE + 0.5);
  }

  function makeTerrainGeometry() {
    const geo = new THREE.BufferGeometry();
    const verts = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const v = j / N;
        const x = (u - 0.5) * SIZE;
        const z = (v - 0.5) * SIZE;
        const y = heightAt(u, v);
        verts.push(x, y, z);
        uvs.push(u, 1 - v);
        colors.push(0.07, 0.16, 0.10);
      }
    }

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i;
        const b = a + 1;
        const c = a + (N + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function buildTrees() {
    trees = [];
    const greens = [0x2f8f5b, 0x3aa66a, 0x1f7a4d, 0x4caf50, 0x2e7d52, 0x5aa66a];

    for (let j = 0; j < TREE_N; j++) {
      for (let i = 0; i < TREE_N; i++) {
        const jitterX = (hash2(i * 3 + 1, j * 5 + 7) - 0.5) * 0.55 / TREE_N;
        const jitterZ = (hash2(i * 7 + 3, j * 3 + 11) - 0.5) * 0.55 / TREE_N;
        const u = clamp01((i + 0.5) / TREE_N + jitterX);
        const v = clamp01((j + 0.5) / TREE_N + jitterZ);
        const x = (u - 0.5) * SIZE;
        const z = (v - 0.5) * SIZE;
        const groundY = heightAt(u, v);
        const cellX = Math.min(N - 1, Math.floor(u * N));
        const cellZ = Math.min(N - 1, Math.floor(v * N));
        const cell = cellZ * N + cellX;

        const emergent = hash2(i * 17 + 9, j * 19 + 4) > 0.94;
        const baseH = 2.0 + hash2(i * 11 + 5, j * 13 + 2) * 2.5;
        const totalH = emergent ? baseH * 1.65 : baseH;
        const th = 0.35 + totalH * 0.22;
        const ch = totalH - th;
        const cr = 0.55 + totalH * 0.14 + hash2(i * 23 + 7, j * 29 + 3) * 0.30;
        const rot = hash2(i * 31 + 2, j * 37 + 5) * Math.PI * 2;
        const colorIdx = Math.floor(hash2(i * 41 + 13, j * 43 + 17) * greens.length);

        trees.push({
          x, z, groundY, th, ch, cr, rot, cell,
          color: new THREE.Color(greens[colorIdx % greens.length])
        });
      }
    }

    const trunkGeo = new THREE.CylinderGeometry(0.10, 0.16, 1, 5);
    trunkGeo.translate(0, 0.5, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1, 0);

    const trunkMat = new THREE.MeshStandardMaterial({color: 0x5b3a24, roughness: 1.0, metalness: 0});
    const crownMat = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.92, metalness: 0, flatShading: true});

    trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, trees.length);
    trunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    crownMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    trunkMesh.frustumCulled = false;
    crownMesh.frustumCulled = false;
    crownMesh.castShadow = !isMobile;
    crownMesh.receiveShadow = false;
    trunkMesh.castShadow = false;
    trunkMesh.receiveShadow = false;

    for (let i = 0; i < trees.length; i++) {
      crownMesh.setColorAt(i, trees[i].color);
    }
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;

    scene.add(trunkMesh);
    scene.add(crownMesh);
  }

  function updateTrees(year, transition) {
    if (!trunkMesh || !crownMesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const futureYear = YEAR_HISTORY_END + (YEAR_FUTURE_END - YEAR_HISTORY_END) * transition;

    for (let idx = 0; idx < trees.length; idx++) {
      const t = trees[idx];
      const historical = deforYear[t.cell] > 0 && deforYear[t.cell] <= year;
      const roadCut = state.layers.road && distRoad[t.cell] < 0.034;
      const projected = projYear[t.cell] > 0;

      let visual = 'full';
      if (historical || roadCut) {
        visual = 'gone';
      } else if (projected) {
        const cutT = futureYear - projYear[t.cell];
        if (cutT >= 0.9) visual = 'gone';
        else if (cutT >= 0) visual = 'stump';
      }

      q.setFromAxisAngle(Y_AXIS, t.rot);

      if (visual === 'full') {
        p.set(t.x, t.groundY, t.z);
        s.set(1, t.th, 1);
        m.compose(p, q, s);
        trunkMesh.setMatrixAt(idx, m);

        p.set(t.x, t.groundY + t.th + t.ch * 0.5, t.z);
        s.set(t.cr, t.ch * 0.55, t.cr);
        m.compose(p, q, s);
        crownMesh.setMatrixAt(idx, m);
      } else if (visual === 'stump') {
        p.set(t.x, t.groundY, t.z);
        s.set(1, 0.65, 1);
        m.compose(p, q, s);
        trunkMesh.setMatrixAt(idx, m);

        p.set(t.x, t.groundY, t.z);
        s.set(0.0001, 0.0001, 0.0001);
        m.compose(p, q, s);
        crownMesh.setMatrixAt(idx, m);
      } else {
        p.set(t.x, t.groundY, t.z);
        s.set(0.0001, 0.0001, 0.0001);
        m.compose(p, q, s);
        trunkMesh.setMatrixAt(idx, m);
        crownMesh.setMatrixAt(idx, m);
      }
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
  }

  function updateGroundColors(year, transition) {
    if (!terrainGeo) return;
    const colors = terrainGeo.attributes.color.array;

    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const idx = j * (N + 1) + i;
        const ci = Math.min(N - 1, i);
        const cj = Math.min(N - 1, j);
        const cell = cj * N + ci;
        const d = deforYear[cell] > 0 && deforYear[cell] <= year;
        const n = noiseCell[cell];

        let r, g, b;
        if (d) {
          r = 0.30 + n * 0.055;
          g = 0.21 + n * 0.045;
          b = 0.13 + n * 0.030;
        } else {
          r = 0.065 + n * 0.028;
          g = 0.175 + n * 0.050;
          b = 0.105 + n * 0.030;
        }

        if (projYear[cell] > 0) {
          const futureYear = YEAR_HISTORY_END + (YEAR_FUTURE_END - YEAR_HISTORY_END) * transition;
          const cutT = futureYear - projYear[cell];
          if (cutT >= 0) {
            const t = clamp01(cutT / 0.35);
            r = lerp(r, 0.92, t);
            g = lerp(g, 0.40, t);
            b = lerp(b, 0.08, t);
          }
        }

        if (state.layers.road && distRoad[cell] < 0.034) {
          r = lerp(r, 0.30, 0.88);
          g = lerp(g, 0.28, 0.88);
          b = lerp(b, 0.24, 0.88);
        }

        colors[idx * 3] = r;
        colors[idx * 3 + 1] = g;
        colors[idx * 3 + 2] = b;
      }
    }

    terrainGeo.attributes.color.needsUpdate = true;
  }

  function buildRoadGeometry(pts, lift) {
    const samples = [];
    const steps = 26;

    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const u = lerp(a.x, b.x, t);
        const v = lerp(a.y, b.y, t);
        if (u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02) continue;
        samples.push({u: clamp01(u), v: clamp01(v)});
      }
    }

    const positions = [];
    const indices = [];
    const width = 2.55;

    for (let i = 0; i < samples.length; i++) {
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const tx = next.u - prev.u;
      const tz = next.v - prev.v;
      const len = Math.hypot(tx, tz) || 1;
      const nx = -tz / len;
      const nz = tx / len;
      const x = (samples[i].u - 0.5) * SIZE;
      const z = (samples[i].v - 0.5) * SIZE;
      const y = heightAt(samples[i].u, samples[i].v) + lift;

      positions.push(x + nx * width * 0.5, y, z + nz * width * 0.5);
      positions.push(x - nx * width * 0.5, y, z - nz * width * 0.5);
    }

    for (let i = 0; i < samples.length - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, c, b, b, c, d);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return {geo, samples};
  }

  function buildRoad() {
    roadGroup = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({color: 0x5b6a7a, roughness: 0.92, metalness: 0.04});

    for (const pts of activeFeatures().road) {
      const lift = 0.13;
      const {geo, samples} = buildRoadGeometry(pts, lift);
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      roadGroup.add(mesh);

      const linePts = samples.map((s) => new THREE.Vector3(
        (s.u - 0.5) * SIZE,
        heightAt(s.u, s.v) + lift + 0.07,
        (s.v - 0.5) * SIZE
      ));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
      const lineMat = new THREE.LineDashedMaterial({
        color: 0xe2e8f0,
        dashSize: 1.2,
        gapSize: 0.8,
        transparent: true,
        opacity: 0.9
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.computeLineDistances();
      roadGroup.add(line);
    }

    roadGroup.traverse((o) => {
      if (o.material) featureMaterials.push(o.material);
    });
    roadGroup.visible = false;
    scene.add(roadGroup);
  }

  function blockMetrics(b) {
    const x0 = (b.x0 - 0.5) * SIZE;
    const x1 = (b.x1 - 0.5) * SIZE;
    const z0 = (b.y0 - 0.5) * SIZE;
    const z1 = (b.y1 - 0.5) * SIZE;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const heights = [
      heightAtWorld(x0, z0), heightAtWorld(x1, z0),
      heightAtWorld(x0, z1), heightAtWorld(x1, z1),
      heightAtWorld(cx, cz)
    ];
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    const top = maxH + 0.22;
    const baseH = Math.max(0.2, maxH - minH + 0.4);
    return {
      x0, x1, z0, z1, cx, cz,
      w: x1 - x0, d: z1 - z0,
      minH, maxH, top, baseH
    };
  }

  function buildUrban() {
    urbanGroup = new THREE.Group();
    const asphaltMat = new THREE.MeshStandardMaterial({color: 0x4a4a48, roughness: 1});
    const padMat = new THREE.MeshStandardMaterial({color: 0x9a998f, roughness: 0.95});
    const parkMat = new THREE.MeshStandardMaterial({color: 0x4f7a3a, roughness: 1});
    const houseMats = [0xe8dfc8, 0xf0e9d6, 0xd9c9a8, 0xcfd8c8, 0xe6d2b5].map(
      (color) => new THREE.MeshStandardMaterial({color, roughness: 0.9})
    );
    const roofMats = [0x9e4a32, 0x7d3b2a, 0x6f4a36, 0xa85a3a, 0x8a6a4a].map(
      (color) => new THREE.MeshStandardMaterial({color, roughness: 0.95})
    );
    const windowMat = new THREE.MeshStandardMaterial({color: 0x2b3940, roughness: 0.6});
    const trunkGeo = new THREE.CylinderGeometry(0.07, 0.10, 0.34, 5);
    const treeGeo = new THREE.IcosahedronGeometry(0.42, 0);
    const trunkMat = new THREE.MeshStandardMaterial({color: 0x5b3a24, roughness: 1});
    const treeMat = new THREE.MeshStandardMaterial({color: 0x2f7d4f, roughness: 1, flatShading: true});
    const roofGeo = new THREE.ConeGeometry(1, 0.55, 4);

    function addTree(x, z, baseY, scale = 1) {
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.set(x, baseY + 0.17 * scale, z);
      trunk.scale.set(scale, scale, scale);
      urbanGroup.add(trunk);
      const crown = new THREE.Mesh(treeGeo, treeMat);
      crown.position.set(x, baseY + 0.52 * scale, z);
      crown.scale.set(scale, scale, scale);
      crown.castShadow = !isMobile;
      urbanGroup.add(crown);
    }

    for (const b of activeFeatures().urban) {
      const m = blockMetrics(b);
      const {x0, x1, z0, z1, w, d} = m;
      const cols = Math.max(2, Math.min(5, Math.round(w / 6)));
      const rows = Math.max(2, Math.min(5, Math.round(d / 6)));
      const street = 0.8;
      const blockW = (w - street * (cols + 1)) / cols;
      const blockD = (d - street * (rows + 1)) / rows;

      if (blockW < 1.0 || blockD < 1.0) continue;

      // Malha de ruas: cada trecho segue a altura local do terreno.
      for (let c = 0; c <= cols; c++) {
        const sx = x0 + street / 2 + c * (blockW + street);
        for (let r = 0; r < rows; r++) {
          const zc = z0 + street + r * (blockD + street) + blockD / 2;
          const y = heightAtWorld(sx, zc);
          const streetMesh = new THREE.Mesh(new THREE.BoxGeometry(street * 0.82, 0.035, blockD * 0.94), asphaltMat);
          streetMesh.position.set(sx, y + 0.035, zc);
          urbanGroup.add(streetMesh);
        }
      }
      for (let r = 0; r <= rows; r++) {
        const sz = z0 + street / 2 + r * (blockD + street);
        for (let c = 0; c < cols; c++) {
          const xc = x0 + street + c * (blockW + street) + blockW / 2;
          const y = heightAtWorld(xc, sz);
          const streetMesh = new THREE.Mesh(new THREE.BoxGeometry(blockW * 0.94, 0.035, street * 0.82), asphaltMat);
          streetMesh.position.set(xc, y + 0.035, sz);
          urbanGroup.add(streetMesh);
        }
      }

      // Quadras: cada uma tem seu próprio lote, casa e, às vezes, praça.
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const bx0 = x0 + street + c * (blockW + street);
          const bz0 = z0 + street + r * (blockD + street);
          const bx = bx0 + blockW / 2;
          const bz = bz0 + blockD / 2;
          const y = heightAtWorld(bx, bz);
          const top = y + 0.10;
          const seed = hash2(c * 17 + 3, r * 23 + 7);
          const isPark = (c + r) % 4 === 0;

          const pad = new THREE.Mesh(
            new THREE.BoxGeometry(blockW * 0.92, 0.10, blockD * 0.92),
            isPark ? parkMat : padMat
          );
          pad.position.set(bx, y + 0.05, bz);
          pad.receiveShadow = true;
          urbanGroup.add(pad);

          if (isPark) {
            addTree(bx - blockW * 0.2, bz + blockD * 0.1, top, 0.9);
            addTree(bx + blockW * 0.2, bz - blockD * 0.15, top, 0.8);
            addTree(bx, bz, top, 0.75);
            continue;
          }

          const houses = seed > 0.55 ? 2 : 1;
          for (let k = 0; k < houses; k++) {
            const px = bx + (k === 0 ? -blockW * 0.22 : blockW * 0.22);
            const pz = bz + (k === 0 ? -blockD * 0.16 : blockD * 0.18);
            const tall = seed > 0.86 && k === 1;
            const hw = 1.1 + hash2(c * 31 + k * 7, r * 13 + 5) * 0.8;
            const hd = 1.1 + hash2(c * 37 + k * 3, r * 19 + 11) * 0.8;
            const hh = tall ? 2.2 + seed * 0.9 : 0.8 + seed * 0.65;

            const body = new THREE.Mesh(new THREE.BoxGeometry(hw, hh, hd), houseMats[(c + r + k) % houseMats.length]);
            body.position.set(px, top + hh / 2, pz);
            body.rotation.y = (hash2(c * 11 + k, r * 7 + 9) - 0.5) * 0.4;
            body.castShadow = !isMobile;
            body.receiveShadow = true;
            urbanGroup.add(body);

            if (!tall) {
              const roof = new THREE.Mesh(roofGeo, roofMats[(c + r + k) % roofMats.length]);
              roof.position.set(px, top + hh + 0.27, pz);
              roof.scale.set(hw * 0.9, 1, hd * 0.9);
              roof.rotation.y = Math.PI / 4;
              roof.castShadow = !isMobile;
              urbanGroup.add(roof);
            }

            const win = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.30, 0.05), windowMat);
            win.position.set(px, top + Math.min(1.1, hh * 0.62), pz + hd / 2 + 0.03);
            urbanGroup.add(win);
          }
        }
      }

      // Árvores no perímetro.
      addTree(x0 + 0.7, z0 + 0.7, heightAtWorld(x0 + 0.7, z0 + 0.7), 1.0);
      addTree(x1 - 0.7, z0 + 0.7, heightAtWorld(x1 - 0.7, z0 + 0.7), 0.9);
      addTree(x0 + 0.7, z1 - 0.7, heightAtWorld(x0 + 0.7, z1 - 0.7), 0.95);
      addTree(x1 - 0.7, z1 - 0.7, heightAtWorld(x1 - 0.7, z1 - 0.7), 1.05);
    }

    urbanGroup.traverse((o) => {
      if (o.material) featureMaterials.push(o.material);
    });
    urbanGroup.visible = false;
    scene.add(urbanGroup);
  }

  function disposeGroup(group) {
    if (!group) return;
    scene.remove(group);
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const mat of mats) mat.dispose();
    });
  }

  function recomputeInfluences() {
    road.fill(0);
    distRoad.fill(Infinity);
    agri.fill(0);
    distAgri.fill(Infinity);
    urban.fill(0);
    distUrban.fill(Infinity);

    const feats = activeFeatures();
    const roads = feats.road.filter((pts) => pts && pts.length >= 2);
    const agriBlocks = feats.agri;
    const urbanBlocks = feats.urban;

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const nx = (x + 0.5) / N;
        const ny = (y + 0.5) / N;

        for (const pts of roads) {
          const d = polyDist(nx, ny, pts);
          if (d < distRoad[i]) distRoad[i] = d;
          const v = Math.exp(-Math.pow(d / 0.058, 2));
          if (v > road[i]) road[i] = v;
        }

        for (const b of agriBlocks) {
          const d = rectDist(nx, ny, b);
          if (d < distAgri[i]) distAgri[i] = d;
          const v = Math.exp(-Math.pow(d / 0.030, 2));
          if (v > agri[i]) agri[i] = v;
        }

        for (const b of urbanBlocks) {
          const d = rectDist(nx, ny, b);
          if (d < distUrban[i]) distUrban[i] = d;
          const v = Math.exp(-Math.pow(d / 0.026, 2));
          if (v > urban[i]) urban[i] = v;
        }
      }
    }

    for (let i = 0; i < N * N; i++) {
      agriEdge[i] = Math.exp(-Math.pow((distAgri[i] - 0.025) / 0.04, 2)) * (1 - 0.75 * agri[i]);
      urbanEdge[i] = Math.exp(-Math.pow((distUrban[i] - 0.020) / 0.038, 2)) * (1 - 0.75 * urban[i]);
      bridge[i] = Math.exp(-Math.pow((distRoad[i] + distAgri[i]) / 0.13, 2)) * (1 - 0.8 * agri[i]);
    }

    buildBranches();
    requestRender();
  }

  function rebuildAllFeatures() {
    disposeGroup(roadGroup);
    disposeGroup(fieldsGroup);
    disposeGroup(urbanGroup);
    roadGroup = null;
    fieldsGroup = null;
    urbanGroup = null;
    featureMaterials.length = 0;

    recomputeInfluences();
    buildRoad();
    buildFields();
    buildUrban();
    updateFeatureVisibility();
    updateFeatureOpacity();
    requestRender();
  }

  function buildFields() {
    fieldsGroup = new THREE.Group();
    const soilMat = new THREE.MeshStandardMaterial({color: 0x6f4d32, roughness: 1.0});
    const hedgeMat = new THREE.MeshStandardMaterial({color: 0x2f5d3a, roughness: 1.0});
    const borderMat = new THREE.LineBasicMaterial({color: 0xe8d48a, transparent: true, opacity: 0.38});

    const cropBases = [0x9fbf4a, 0xc9b34a, 0x7fa83c, 0x8f9a3a, 0xb58a3a].map(
      (color) => new THREE.MeshStandardMaterial({color, roughness: 0.95})
    );
    const cropRows = [0xb7d05a, 0xe0c85a, 0x93bf4a, 0xa8b04a, 0xc9a04a].map(
      (color) => new THREE.MeshStandardMaterial({color, roughness: 0.95})
    );

    const trunkGeo = new THREE.CylinderGeometry(0.07, 0.10, 0.34, 5);
    const bushGeo = new THREE.IcosahedronGeometry(0.38, 0);
    const trunkMat = new THREE.MeshStandardMaterial({color: 0x5b3a24, roughness: 1.0});
    const bushMat = new THREE.MeshStandardMaterial({color: 0x2f7d4f, roughness: 1.0, flatShading: true});

    function addBush(x, z, baseY, scale = 1) {
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.set(x, baseY + 0.17 * scale, z);
      trunk.scale.set(scale, scale, scale);
      fieldsGroup.add(trunk);

      const crown = new THREE.Mesh(bushGeo, bushMat);
      crown.position.set(x, baseY + 0.46 * scale, z);
      crown.scale.set(scale, scale, scale);
      crown.castShadow = !isMobile;
      fieldsGroup.add(crown);
    }

    const agriBlocks = activeFeatures().agri;
    for (let bi = 0; bi < agriBlocks.length; bi++) {
      const b = agriBlocks[bi];
      const m = blockMetrics(b);
      const {x0, x1, z0, z1, w, d, cx, cz, top, baseH} = m;

      // Base de solo do bloco (uma espécie de terraço no relevo).
      const base = new THREE.Mesh(new THREE.BoxGeometry(w, baseH, d), soilMat);
      base.position.set(cx, top - baseH / 2, cz);
      base.receiveShadow = true;
      fieldsGroup.add(base);

      // Cerca viva no perímetro: quebra o desenho de "quadrado listrado".
      const hedgeH = 0.30;
      const hedgeT = 0.38;
      const hedges = [
        {x: cx, z: z0 + hedgeT / 2, w: w, d: hedgeT},
        {x: cx, z: z1 - hedgeT / 2, w: w, d: hedgeT},
        {x: x0 + hedgeT / 2, z: cz, w: hedgeT, d: d},
        {x: x1 - hedgeT / 2, z: cz, w: hedgeT, d: d}
      ];
      for (const hedge of hedges) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(hedge.w, hedgeH, hedge.d), hedgeMat);
        mesh.position.set(hedge.x, top + hedgeH / 2, hedge.z);
        mesh.receiveShadow = true;
        fieldsGroup.add(mesh);
      }

      // Mosaico de talhões com cores e orientações diferentes.
      const cols = w > 19 ? 3 : 2;
      const rows = d > 22 ? 2 : 2;
      const margin = 0.95;
      const plotW = (w - margin * 2) / cols;
      const plotD = (d - margin * 2) / rows;

      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const px = x0 + margin + plotW * (c + 0.5);
          const pz = z0 + margin + plotD * (r + 0.5);
          const seed = hash2(bi * 31 + c * 7 + 3, r * 13 + 11);
          const cropIdx = Math.floor(seed * cropBases.length);

          const plot = new THREE.Mesh(
            new THREE.BoxGeometry(plotW * 0.92, 0.09, plotD * 0.92),
            cropBases[cropIdx]
          );
          plot.position.set(px, top + 0.045, pz);
          plot.receiveShadow = true;
          fieldsGroup.add(plot);

          const rowCount = 5 + (c + r) % 3;
          const alongX = (c + r) % 2 === 0;
          for (let k = 0; k < rowCount; k++) {
            const t = (k + 0.5) / rowCount;
            const row = new THREE.Mesh(
              alongX
                ? new THREE.BoxGeometry(plotW * 0.84, 0.13, 0.15)
                : new THREE.BoxGeometry(0.15, 0.13, plotD * 0.84),
              cropRows[cropIdx]
            );
            if (alongX) {
              row.position.set(px, top + 0.13, pz + (t - 0.5) * plotD * 0.78);
            } else {
              row.position.set(px + (t - 0.5) * plotW * 0.78, top + 0.13, pz);
            }
            row.receiveShadow = true;
            fieldsGroup.add(row);
          }

          const plotCorners = [
            new THREE.Vector3(px - plotW * 0.46, top + 0.16, pz - plotD * 0.46),
            new THREE.Vector3(px + plotW * 0.46, top + 0.16, pz - plotD * 0.46),
            new THREE.Vector3(px + plotW * 0.46, top + 0.16, pz + plotD * 0.46),
            new THREE.Vector3(px - plotW * 0.46, top + 0.16, pz + plotD * 0.46)
          ];
          const plotBorder = new THREE.BufferGeometry().setFromPoints([...plotCorners, plotCorners[0]]);
          fieldsGroup.add(new THREE.Line(plotBorder, borderMat));

          if (seed > 0.62) {
            addBush(px + plotW * 0.32, pz - plotD * 0.30, top + 0.08, 0.8 + seed * 0.25);
          }
        }
      }

      // Pequenas árvores na borda do bloco, como quebra-ventos.
      addBush(x0 + 0.8, z0 + 0.8, top + 0.08, 1.0);
      addBush(x1 - 0.8, z0 + 0.8, top + 0.08, 1.1);
      addBush(x0 + 0.8, z1 - 0.8, top + 0.08, 1.05);
      addBush(x1 - 0.8, z1 - 0.8, top + 0.08, 0.95);
    }

    fieldsGroup.traverse((o) => {
      if (o.material) featureMaterials.push(o.material);
    });
    fieldsGroup.visible = false;
    scene.add(fieldsGroup);
  }

  function buildContours() {
    const levels = [0.18, 0.32, 0.46, 0.60, 0.74, 0.88];
    const positions = [];
    const cs = SIZE / N;

    const point = (x, z, level) => {
      positions.push(x * cs - SIZE / 2, level * TERRAIN_H + 0.4 + 0.09, z * cs - SIZE / 2);
    };

    for (let y = 0; y < N - 1; y++) {
      for (let x = 0; x < N - 1; x++) {
        const v0 = relief[y * N + x];
        const v1 = relief[y * N + x + 1];
        const v2 = relief[(y + 1) * N + x + 1];
        const v3 = relief[(y + 1) * N + x];

        for (const level of levels) {
          const intersections = [];
          const edge = (a, bb, ax, az, bx, bz) => {
            if ((a < level) !== (bb < level)) {
              const t = (level - a) / ((bb - a) || 1);
              intersections.push({x: lerp(ax, bx, t), z: lerp(az, bz, t)});
            }
          };
          edge(v0, v1, x, y, x + 1, y);
          edge(v1, v2, x + 1, y, x + 1, y + 1);
          edge(v2, v3, x + 1, y + 1, x, y + 1);
          edge(v3, v0, x, y + 1, x, y);

          if (intersections.length === 2) {
            point(intersections[0].x, intersections[0].z, level);
            point(intersections[1].x, intersections[1].z, level);
          } else if (intersections.length === 4) {
            point(intersections[0].x, intersections[0].z, level);
            point(intersections[1].x, intersections[1].z, level);
            point(intersections[2].x, intersections[2].z, level);
            point(intersections[3].x, intersections[3].z, level);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({color: 0x9be7ff, transparent: true, opacity: 0.78});
    contourGroup = new THREE.LineSegments(geo, mat);
    contourGroup.visible = false;
    scene.add(contourGroup);
  }

  function buildSlopeOverlay() {
    slopeCanvas = document.createElement('canvas');
    slopeCanvas.width = N;
    slopeCanvas.height = N;
    const ctx = slopeCanvas.getContext('2d');
    const img = ctx.createImageData(N, N);

    for (let i = 0; i < N * N; i++) {
      const s = slope[i];
      let r = 0, g = 0, b = 0, a = 0;
      if (s < 0.38) {
        const t = 1 - s / 0.38;
        r = 251; g = 191; b = 36; a = 26 + t * 58;
      } else if (s > 0.62) {
        const t = (s - 0.62) / 0.38;
        r = 56; g = 189; b = 248; a = 22 + t * 50;
      }
      const o = i * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = a;
    }
    ctx.putImageData(img, 0, 0);

    slopeTexture = new THREE.CanvasTexture(slopeCanvas);
    slopeTexture.minFilter = THREE.LinearFilter;
    slopeTexture.magFilter = THREE.LinearFilter;

    const mat = new THREE.MeshBasicMaterial({
      map: slopeTexture,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    slopeOverlay = new THREE.Mesh(terrainGeo, mat);
    slopeOverlay.position.y = 0.045;
    slopeOverlay.visible = false;
    slopeOverlay.renderOrder = 1;
    scene.add(slopeOverlay);
  }

  function buildRiskPlane() {
    riskCanvas = document.createElement('canvas');
    riskCanvas.width = N;
    riskCanvas.height = N;
    riskCtx = riskCanvas.getContext('2d');

    riskTexture = new THREE.CanvasTexture(riskCanvas);
    riskTexture.minFilter = THREE.LinearFilter;
    riskTexture.magFilter = THREE.LinearFilter;

    riskPlaneMat = new THREE.MeshBasicMaterial({
      map: riskTexture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false
    });

    const geo = new THREE.PlaneGeometry(SIZE, SIZE);
    riskPlane = new THREE.Mesh(geo, riskPlaneMat);
    riskPlane.rotation.x = -Math.PI / 2;
    riskPlane.position.y = 17.0;
    riskPlane.visible = false;
    riskPlane.renderOrder = 3;
    scene.add(riskPlane);

    const bgGeo = new THREE.PlaneGeometry(SIZE, SIZE);
    riskBackdropMat = new THREE.MeshBasicMaterial({
      color: 0x04100a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false
    });
    riskBackdrop = new THREE.Mesh(bgGeo, riskBackdropMat);
    riskBackdrop.rotation.x = -Math.PI / 2;
    riskBackdrop.position.y = 16.8;
    riskBackdrop.visible = false;
    riskBackdrop.renderOrder = 2;
    scene.add(riskBackdrop);

    const y = 17.05;
    const borderPts = [
      new THREE.Vector3(-SIZE / 2, y, -SIZE / 2),
      new THREE.Vector3(SIZE / 2, y, -SIZE / 2),
      new THREE.Vector3(SIZE / 2, y, SIZE / 2),
      new THREE.Vector3(-SIZE / 2, y, SIZE / 2)
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints([...borderPts, borderPts[0]]);
    riskBorder = new THREE.Line(borderGeo, new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.35,
      fog: false
    }));
    riskBorder.visible = false;
    scene.add(riskBorder);
  }

  function buildProjectionDots() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,.95)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(32, 32, 30, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    projectionDots = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        map: tex,
        color: 0xff9a4d,
        size: 2.0,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        alphaTest: 0.03,
        blending: THREE.AdditiveBlending,
        fog: false
      })
    );
    projectionDots.visible = false;
    projectionDots.frustumCulled = false;
    projectionDots.renderOrder = 5;
    scene.add(projectionDots);
  }

  function buildScan() {
    scanGroup = new THREE.Group();
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.06, SIZE),
      new THREE.MeshBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.9, depthWrite: false, fog: false})
    );
    const glow = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.03, SIZE),
      new THREE.MeshBasicMaterial({color: 0x38bdf8, transparent: true, opacity: 0.16, depthWrite: false, fog: false})
    );
    bar.position.y = 17.2;
    glow.position.y = 17.18;
    scanGroup.add(bar, glow);
    scanGroup.visible = false;
    scene.add(scanGroup);
  }

  function initThree() {
    if (typeof THREE === 'undefined' || typeof THREE.OrbitControls === 'undefined') {
      showFallback();
      return false;
    }

    const canvas = document.getElementById('scene');

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      showFallback();
      return false;
    }

    Y_AXIS = new THREE.Vector3(0, 1, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    renderer.setClearColor(0x07110c, 1);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = !isMobile;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x07110c, 0.0062);

    raycaster = new THREE.Raycaster();
    pointerNDC = new THREE.Vector2();
    drawPreviewGroup = new THREE.Group();
    scene.add(drawPreviewGroup);

    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    camera.position.set(90, 76, 90);

    controls = new THREE.OrbitControls(camera, canvas);
    controls.target.set(0, 2.5, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.085;
    controls.enablePan = false;
    controls.minDistance = 55;
    controls.maxDistance = 175;
    controls.minPolarAngle = Math.PI * 0.10;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.8;
    controls.addEventListener('change', requestRender);

    scene.add(new THREE.HemisphereLight(0xb8f5d8, 0x1a1208, 0.62));

    const sun = new THREE.DirectionalLight(0xfff2d0, 1.15);
    sun.position.set(46, 72, 22);
    if (!isMobile) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -62;
      sun.shadow.camera.right = 62;
      sun.shadow.camera.top = 62;
      sun.shadow.camera.bottom = -62;
      sun.shadow.camera.near = 1;
      sun.shadow.camera.far = 200;
      sun.shadow.bias = -0.0007;
    }
    scene.add(sun);

    const rim = new THREE.DirectionalLight(0x6ee7b7, 0.32);
    rim.position.set(-45, 28, -55);
    scene.add(rim);

    terrainGeo = makeTerrainGeometry();
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0,
      flatShading: false
    });
    terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.receiveShadow = true;
    scene.add(terrain);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(SIZE + 2, 2, SIZE + 2),
      new THREE.MeshStandardMaterial({color: 0x0b1712, roughness: 1, metalness: 0})
    );
    plinth.position.y = -1.1;
    plinth.receiveShadow = true;
    scene.add(plinth);

    const edgePts = [
      new THREE.Vector3(-SIZE / 2, 0.15, -SIZE / 2),
      new THREE.Vector3(SIZE / 2, 0.15, -SIZE / 2),
      new THREE.Vector3(SIZE / 2, 0.15, SIZE / 2),
      new THREE.Vector3(-SIZE / 2, 0.15, SIZE / 2)
    ];
    const edgeGeo = new THREE.BufferGeometry().setFromPoints([...edgePts, edgePts[0]]);
    const edgeLine = new THREE.Line(edgeGeo, new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.22
    }));
    scene.add(edgeLine);

    buildTrees();
    rebuildAllFeatures();
    buildContours();
    buildSlopeOverlay();
    buildRiskPlane();
    buildProjectionDots();
    buildScan();

    updateWorldVisual();
    return true;
  }

  function showFallback() {
    const el = document.getElementById('sceneFallback');
    if (el) el.hidden = false;
    const tag = document.getElementById('sceneTag');
    if (tag) tag.textContent = '3D indisponível';
    const hero = document.getElementById('heroAction');
    if (hero) hero.classList.add('is-hidden');
  }

  function resizeRenderer() {
    if (!renderer || !camera) return;
    const wrap = document.getElementById('sceneWrap');
    const size = Math.max(2, Math.floor(wrap.clientWidth));
    W = size;
    H = size;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    requestRender();
  }

  /* ============================================================
     Texturas de risco
     ============================================================ */
  const RISK_STOPS = [
    [0.00, 16, 185, 129, 0],
    [0.22, 52, 211, 153, 42],
    [0.42, 251, 191, 36, 132],
    [0.62, 249, 115, 22, 192],
    [0.82, 239, 68, 68, 228],
    [1.00, 248, 113, 113, 245]
  ];

  function riskColor(t) {
    t = clamp01(t);
    for (let i = 0; i < RISK_STOPS.length - 1; i++) {
      const A = RISK_STOPS[i], B = RISK_STOPS[i + 1];
      if (t <= B[0]) {
        const u = (t - A[0]) / ((B[0] - A[0]) || 1);
        return [
          Math.round(lerp(A[1], B[1], u)),
          Math.round(lerp(A[2], B[2], u)),
          Math.round(lerp(A[3], B[3], u)),
          Math.round(lerp(A[4], B[4], u))
        ];
      }
    }
    const last = RISK_STOPS[RISK_STOPS.length - 1];
    return [last[1], last[2], last[3], last[4]];
  }

  function updateRiskTexture() {
    if (!riskCtx) return;
    const img = riskCtx.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const [r, g, b, a] = riskColor(risk[i]);
      const o = i * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      // O mapa destaca só a floresta que ainda existe; áreas já abertas
      // não precisam de cor de risco.
      img.data[o + 3] = deforYear[i] > 0 ? 0 : a;
    }
    riskCtx.putImageData(img, 0, 0);
    if (riskTexture) riskTexture.needsUpdate = true;
  }

  function updateRiskPlane() {
    if (!riskPlaneMat || !riskPlane) return;
    let op = 0;
    if (hasLayers()) {
      if (state.step === 3) {
        op = state.riskVisible ? 1 : state.learnProgress;
      } else if (state.step === 4) {
        // No futuro, o foco é o corte raso das árvores; o mapa de risco fica leve.
        op = state.transition * 0.45;
      }
    }
    riskPlaneMat.opacity = op;
    riskPlane.visible = op > 0.01;
    if (riskBackdrop) {
      riskBackdrop.visible = op > 0.01;
      riskBackdropMat.opacity = 0.48 * op;
    }
    if (riskBorder) {
      riskBorder.visible = op > 0.01;
      riskBorder.material.opacity = 0.35 * op;
    }
    if (scanGroup) scanGroup.visible = state.busy === 'learn';
    requestRender();
  }

  function updateScanLine() {
    if (!scanGroup) return;
    scanGroup.position.x = -SIZE / 2 + SIZE * state.learnProgress;
    scanGroup.visible = state.busy === 'learn';
  }

  /* ============================================================
     Visual do mundo
     ============================================================ */
  function updateFeatureVisibility() {
    if (roadGroup) roadGroup.visible = !!state.layers.road;
    if (fieldsGroup) fieldsGroup.visible = !!state.layers.agri;
    if (urbanGroup) urbanGroup.visible = !!state.layers.urban;
    // O relevo agora é o próprio terreno 3D; as camadas antigas ficam ocultas.
    if (contourGroup) contourGroup.visible = false;
    if (slopeOverlay) slopeOverlay.visible = false;
    requestRender();
  }

  function updateFeatureOpacity() {
    const alpha = 1;

    for (const mat of new Set(featureMaterials)) {
      mat.opacity = alpha;
      if (mat.transparent !== false) {
        mat.transparent = false;
        mat.needsUpdate = true;
      }
      mat.depthWrite = true;
    }
    requestRender();
  }

  function updateProjectionMarkers() {
    if (!projectionDots) return;
    const cells = [];
    for (let i = 0; i < N * N; i++) {
      if (projYear[i]) cells.push({i, year: projYear[i]});
    }
    cells.sort((a, b) => a.year - b.year);

    const positions = [];
    for (const cell of cells) {
      const x = ((cell.i % N) + 0.5) / N * SIZE - SIZE / 2;
      const z = (Math.floor(cell.i / N) + 0.5) / N * SIZE - SIZE / 2;
      positions.push(x, 17.12, z);
    }
    projectionDotYears = cells.map((cell) => cell.year);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setDrawRange(0, 0);
    projectionDots.geometry.dispose();
    projectionDots.geometry = geo;
    projectionDots.visible = false;
    projectionDots.material.opacity = 0;
    requestRender();
  }

  function updateWorldVisual() {
    const displayYear = (state.step === 1 || state.step === 2) ? state.year : YEAR_HISTORY_END;
    const futureYear = YEAR_HISTORY_END + (YEAR_FUTURE_END - YEAR_HISTORY_END) * state.transition;
    updateGroundColors(displayYear, state.transition);
    updateTrees(displayYear, state.transition);
    updateFeatureOpacity();
    if (projectionDots) {
      let count = 0;
      while (count < projectionDotYears.length && projectionDotYears[count] <= futureYear) count++;
      const show = state.step === 4 && count > 0;
      projectionDots.visible = show;
      projectionDots.material.opacity = show ? 0.95 : 0;
      projectionDots.geometry.setDrawRange(0, show ? count : 0);
    }
    updateRiskPlane();
    requestRender();
  }

  /* ============================================================
     Câmera
     ============================================================ */
  function setCameraPreset(kind) {
    if (!camera || !controls) return;
    const mapPos = new THREE.Vector3(90, 76, 90);
    const riskPos = new THREE.Vector3(66, 132, 66);

    if (reduceMotion) {
      const pos = kind === 'risk' ? riskPos : mapPos;
      camera.position.copy(pos);
      controls.target.set(0, kind === 'risk' ? 8 : 2.5, 0);
      controls.update();
      requestRender();
      return;
    }

    camTween = {
      from: camera.position.clone(),
      to: kind === 'risk' ? riskPos : mapPos,
      targetFrom: controls.target.clone(),
      targetTo: new THREE.Vector3(0, kind === 'risk' ? 8 : 2.5, 0),
      t: 0,
      duration: 0.85
    };
    controls.enabled = false;
  }

  function updateCamTween(dt) {
    if (!camTween) return;
    camTween.t = Math.min(1, camTween.t + dt / camTween.duration);
    const e = easeInOut(camTween.t);
    camera.position.lerpVectors(camTween.from, camTween.to, e);
    controls.target.lerpVectors(camTween.targetFrom, camTween.targetTo, e);
    camera.lookAt(controls.target);
    requestRender();
    if (camTween.t >= 1) {
      camTween = null;
      controls.enabled = true;
      controls.update();
    }
  }

  /* ============================================================
     Animações
     ============================================================ */
  let anim = null;

  function startAnim(kind, duration, from, to, onDone) {
    if (reduceMotion) {
      applyAnim(kind, to);
      if (onDone) onDone();
      return;
    }
    anim = {kind, start: performance.now(), duration, from, to, onDone};
  }

  function applyAnim(kind, v) {
    if (kind === 'history') {
      state.year = Math.round(v);
      updateWorldVisual();
      updateYearUI();
    } else if (kind === 'learn') {
      state.learnProgress = v;
      updateRiskPlane();
      updateScanLine();
      updateSceneTag();
    } else if (kind === 'future') {
      state.transition = v;
      state.projected = v >= 0.99;
      updateWorldVisual();
      updateRiskPlane();
      syncFutureUI();
    }
  }

  function updateAnim(now) {
    if (!anim) return;
    const t = clamp01((now - anim.start) / anim.duration);
    const v = anim.from + (anim.to - anim.from) * easeInOut(t);
    applyAnim(anim.kind, v);
    if (t >= 1) {
      const done = anim.onDone;
      anim = null;
      if (done) done();
    }
  }

  function cancelAnim() {
    anim = null;
    state.busy = null;
  }

  let lastFrame = performance.now();

  function loop(now) {
    requestAnimationFrame(loop);
    if (document.hidden) return;
    state.time = now / 1000;
    updateAnim(now);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    if (camTween) updateCamTween(dt);
    if (controls) {
      const changed = controls.update();
      if (changed) needsRender = true;
    }
    if (needsRender && renderer && scene && camera) {
      renderer.render(scene, camera);
      needsRender = false;
    }
  }

  /* ============================================================
     UI
     ============================================================ */
  const STEPS = [
    {
      n: '01',
      kicker: 'O ponto de partida',
      title: 'A floresta é o ponto de partida.',
      text: 'Um território contínuo, sem desmatamento. É a floresta intacta onde a história começa — e o exemplo inicial para ensinar a IA. No próximo passo, você escolhe as pistas que explicam o que acontece.',
      hint: 'Avance para escolher as pistas que vão ensinar a IA.'
    },
    {
      n: '02',
      kicker: 'As pistas',
      title: 'Você mostra as pistas. A IA aprende a dinâmica.',
      text: 'Ligue rodovia, agricultura e urbanização. Cada combinação mostra um jeito diferente de o desmatamento avançar. É assim que você apresenta à IA os fatores que explicam o fenômeno.',
      hint: 'Ligue as pistas. A floresta recua na hora.'
    },
    {
      n: '03',
      kicker: 'O aprendizado',
      title: 'Você ensina. A IA aprende.',
      text: 'Você mostra o histórico: onde havia estrada, agricultura, cidade e relevo — e o que aconteceu depois. A IA compara os exemplos, reconhece padrões e aprende a dinâmica do desmatamento. O mapa de risco é a leitura dela para apoiar decisões.',
      hint: 'Toque em “Ensinar com o passado”.'
    },
    {
      n: '04',
      kicker: 'O futuro',
      title: 'O futuro que a IA aprendeu a projetar.',
      text: 'Com os padrões que aprendeu, a IA projeta o território até 2040. As frentes avançam e se encontram; faixas finas de floresta somem primeiro.',
      hint: 'Cenário de risco, não previsão exata. Arraste a linha do tempo.'
    }
  ];

  const el = {
    scene: document.getElementById('scene'),
    sceneWrap: document.getElementById('sceneWrap'),
    sceneTag: document.getElementById('sceneTag'),
    story: document.querySelector('.story'),
    sceneFallback: document.getElementById('sceneFallback'),
    heroAction: document.getElementById('heroAction'),
    heroIcon: document.getElementById('heroIcon'),
    heroLabel: document.getElementById('heroLabel'),
    storyNum: document.getElementById('storyNum'),
    storyKicker: document.getElementById('storyKicker'),
    storyTitle: document.getElementById('storyTitle'),
    storyText: document.getElementById('storyText'),
    storyHint: document.getElementById('storyHint'),
    disclaimer: document.getElementById('disclaimer'),
    prevBtn: document.getElementById('prevBtn'),
    nextBtn: document.getElementById('nextBtn'),
    closing: document.getElementById('closing'),
    legend: document.getElementById('legend'),
    historyControls: document.getElementById('historyControls'),
    layerControls: document.getElementById('layerControls'),
    futureControls: document.getElementById('futureControls'),
    yearRange: document.getElementById('yearRange'),
    yearLabel: document.getElementById('yearLabel'),
    historyPlay: document.getElementById('historyPlay'),
    futurePlay: document.getElementById('futurePlay'),
    changeLayersBtn: document.getElementById('changeLayersBtn'),
    transitionRange: document.getElementById('transitionRange'),
    resetBtn: document.getElementById('resetBtn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    stepPills: [...document.querySelectorAll('.step-pill')],
    layerBtns: [...document.querySelectorAll('[data-layer]')]
  };

  function legendChip(color, label, type = 'swatch') {
    return `<span class="legend-item"><span class="legend-${type}" style="background:${color}"></span>${label}</span>`;
  }

  function updateLegend() {
    let html = '';
    if (state.step === 1) {
      html = legendChip('#2f7d55', 'Floresta');
    } else if (state.step === 2) {
      html = legendChip('#2f7d55', 'Floresta') +
        legendChip('#7a5538', 'Desmatado') +
        legendChip('#64748b', 'Rodovia', 'line') +
        legendChip('#8da33f', 'Agricultura') +
        legendChip('#fb923c', 'Urbanização');
      const notes = [];
      if (state.layers.road && state.layers.agri) notes.push('borda agrícola > estrada · corredor ↑');
      else if (state.layers.road) notes.push('estrada sozinha: risco mais fraco');
      else if (state.layers.agri) notes.push('borda agrícola: risco forte');
      if (state.layers.urban) notes.push('borda urbana ↑');
      notes.push('relevo 3D: plano ↑ · íngreme ↓');
      html += `<span class="legend-note">${notes.join(' · ')}</span>`;
    } else if (state.step === 3) {
      html = '<span class="legend-item">Risco</span><span class="legend-gradient"></span><span class="legend-item">baixo → alto</span>';
      const notes = [];
      if (state.layers.road && state.layers.agri) notes.push('borda agrícola > estrada · corredor ↑');
      else if (state.layers.road) notes.push('estrada sozinha: risco mais fraco');
      else if (state.layers.agri) notes.push('borda agrícola: risco forte');
      if (state.layers.urban) notes.push('borda urbana ↑');
      notes.push('relevo 3D: plano ↑ · íngreme ↓');
      html += `<span class="legend-note">${notes.join(' · ')}</span>`;
    } else {
      html = legendChip('#7a5538', 'Passado') +
        legendChip('#fb923c', 'Futuro') +
        '<span class="legend-item">Risco</span><span class="legend-gradient"></span>';
    }
    el.legend.innerHTML = html;
  }

  function updateSceneTag() {
    if (state.drawMode) {
      el.sceneTag.textContent = 'desenhando';
      return;
    }
    if (state.step === 1) {
      el.sceneTag.textContent = '2000';
    } else if (state.step === 2) {
      el.sceneTag.textContent = String(state.year);
    } else if (state.step === 3) {
      if (state.busy === 'learn') el.sceneTag.textContent = 'aprendendo…';
      else if (state.learned) el.sceneTag.textContent = 'mapa de risco';
      else el.sceneTag.textContent = 'passado';
    } else {
      if (state.transition <= 0.01) el.sceneTag.textContent = '2024';
      else if (state.transition >= 0.99) el.sceneTag.textContent = '2040';
      else el.sceneTag.textContent = '2024 → 2040';
    }
  }

  function updateStoryHint() {
    if (state.drawMode) {
      if (state.drawError) {
        el.storyHint.textContent = state.drawError;
        return;
      }
      el.storyHint.textContent = state.drawTool === 'road'
        ? 'Arraste no mapa para desenhar uma rodovia. Deixe margem das áreas.'
        : state.drawTool === 'agri'
          ? 'Arraste um retângulo para criar uma área agrícola, com margem das outras pistas.'
          : 'Arraste um retângulo para criar uma área urbana, com margem das outras pistas.';
      return;
    }

    let hint = STEPS[state.step - 1].hint;

    if (state.step === 1) {
      hint = 'Avance para escolher as pistas que vão ensinar a IA.';
    } else if (state.step === 2) {
      if (!hasLayers()) {
        hint = 'Ligue pelo menos uma pista para continuar.';
      } else {
        hint = 'Cada pista ensina um padrão. Avance para o risco.';
      }
    } else if (state.step === 3) {
      if (!hasLayers()) {
        hint = 'Ligue pelo menos uma pista para a IA aprender.';
      } else if (!state.learned) {
        hint = 'Toque em “Ensinar com o passado”.';
      } else {
        const notes = [];
        if (state.layers.urban) notes.push('A IA aprendeu que a borda urbana é um vetor forte.');
        if (state.layers.road && state.layers.agri) notes.push('Ela aprendeu que a borda agrícola pesa mais que a estrada e que o corredor entre elas concentra risco.');
        else if (state.layers.agri) notes.push('Ela aprendeu que a borda da agricultura é o principal vetor.');
        else if (state.layers.road) notes.push('Ela aprendeu que a estrada sozinha cria um risco mais fraco.');
        notes.push('O relevo também conta: plano ↑ risco; íngreme ↓ risco.');
        notes.push('A expansão abre ramos em espinha de peixe; faixas finas entre áreas abertas concentram mais risco.');
        hint = notes.join(' ');
      }
    } else {
      if (!hasLayers()) {
        hint = 'Volte e ligue pelo menos uma pista para projetar o futuro.';
      } else if (state.transition < 0.99) {
        hint = 'Cenário de risco, não previsão exata. Arraste a linha do tempo.';
      } else {
        const names = activeLayerNames();
        hint = `A IA aprendeu com: ${names.length ? names.join(' + ') : 'nenhuma pista'}. Arraste de volta para rever o passado.`;
      }
    }

    el.storyHint.textContent = hint;
  }

  function updateDrawButtons() {
    for (const btn of el.drawToolBtns) {
      const on = btn.dataset.draw === state.drawTool;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function updateHero() {
    let mode = null;
    if (!state.busy && !state.drawMode && hasLayers()) {
      if (state.step === 3 && !state.learned) mode = 'learn';
      else if (state.step === 4 && state.transition < 0.04) mode = 'future';
    }

    if (!mode) {
      el.heroAction.classList.add('is-hidden');
      el.heroAction.setAttribute('aria-hidden', 'true');
      el.heroAction.tabIndex = -1;
      el.heroAction.dataset.action = '';
      return;
    }

    el.heroAction.classList.remove('is-hidden');
    el.heroAction.setAttribute('aria-hidden', 'false');
    el.heroAction.tabIndex = 0;
    el.heroAction.dataset.action = mode;

    if (mode === 'learn') {
      el.heroIcon.textContent = '✦';
      el.heroLabel.textContent = 'Ensinar com o passado';
    } else {
      el.heroIcon.textContent = '▶';
      el.heroLabel.textContent = 'Ver o futuro';
    }
  }

  function updateLayerButtons() {
    for (const btn of el.layerBtns) {
      const on = !!state.layers[btn.dataset.layer];
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function updateTransitionUI() {
    el.transitionRange.value = String(state.transition);
    el.futurePlay.textContent = state.transition >= 0.99 ? '↻ Ver de novo' : '▶ Ver o futuro';
  }

  function updateYearUI() {
    el.yearRange.value = String(state.year);
    el.yearLabel.textContent = String(state.year);
    updateSceneTag();
  }

  function syncFutureUI() {
    updateSceneTag();
    updateStoryHint();
    updateHero();
    updateTransitionUI();
    el.closing.hidden = state.step !== 4;
    requestRender();
  }

  function updateUI() {
    const data = STEPS[state.step - 1];
    el.storyNum.textContent = data.n;
    el.storyKicker.textContent = data.kicker;
    el.storyTitle.textContent = data.title;
    el.storyText.textContent = data.text;

    for (const pill of el.stepPills) {
      const n = Number(pill.dataset.step);
      pill.classList.toggle('is-active', n === state.step);
      pill.classList.toggle('is-done', n < state.step);
      pill.setAttribute('aria-current', n === state.step ? 'step' : 'false');
    }

    el.prevBtn.disabled = state.step === 1;
    el.nextBtn.disabled = (state.step === 2 || state.step === 3) && !hasLayers();
    el.nextBtn.textContent = state.step === 1
      ? 'Escolher pistas →'
      : state.step === 2
        ? 'Ver o risco →'
        : state.step === 3
          ? 'Ver o futuro →'
          : 'Recomeçar';

    el.historyControls.hidden = true;
    el.layerControls.hidden = !(state.step === 2 || state.step === 3);
    el.futureControls.hidden = state.step !== 4;
    el.disclaimer.hidden = state.step !== 3;
    el.closing.hidden = state.step !== 4;

    updateStoryHint();
    updateHero();
    updateLegend();
    updateSceneTag();
    updateLayerButtons();
    updateTransitionUI();

    let aria = 'Território 3D ilustrativo.';
    if (state.step === 1) aria = 'Território 3D com floresta intacta no ano 2000.';
    else if (state.step === 2) aria = 'Território 3D com camadas de rodovia, agricultura e urbanização.';
    else if (state.step === 3) aria = 'Território 3D com mapa de risco sobre a floresta.';
    else aria = 'Território 3D comparando o passado com a projeção futura.';
    document.getElementById('scene').setAttribute('aria-label', aria);

    updateFeatureVisibility();
    requestRender();
  }

  /* ============================================================
     Desenho livre
     ============================================================ */
  const DRAW_MARGIN = 0.032;
  const DRAW_ROAD_MARGIN = 0.042;
  let drawErrorTimer = null;

  function rectOverlaps(a, b, margin = DRAW_MARGIN) {
    return a.x0 < b.x1 + margin && a.x1 > b.x0 - margin &&
      a.y0 < b.y1 + margin && a.y1 > b.y0 - margin;
  }

  function polylineNearRect(pts, b, margin = DRAW_ROAD_MARGIN) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], c = pts[i + 1];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const px = lerp(a.x, c.x, t);
        const py = lerp(a.y, c.y, t);
        if (rectDist(px, py, b) < margin) return true;
      }
    }
    return false;
  }

  function rectFromStroke(start, end) {
    return {
      x0: Math.min(start.u, end.u),
      y0: Math.min(start.v, end.v),
      x1: Math.max(start.u, end.u),
      y1: Math.max(start.v, end.v)
    };
  }

  function canPlaceRect(item) {
    const feats = activeFeatures();
    for (const b of feats.agri) if (rectOverlaps(item, b)) return false;
    for (const b of feats.urban) if (rectOverlaps(item, b)) return false;
    for (const pts of feats.road) if (polylineNearRect(pts, item)) return false;
    return true;
  }

  function canPlaceRoad(pts) {
    const feats = activeFeatures();
    for (const b of feats.agri) if (polylineNearRect(pts, b)) return false;
    for (const b of feats.urban) if (polylineNearRect(pts, b)) return false;
    return true;
  }

  function setDrawError(message) {
    state.drawError = message;
    updateStoryHint();
    window.clearTimeout(drawErrorTimer);
    drawErrorTimer = window.setTimeout(() => {
      state.drawError = null;
      updateStoryHint();
    }, 2800);
  }

  function clearDrawPreview() {
    if (!drawPreviewGroup) return;
    for (const child of [...drawPreviewGroup.children]) {
      drawPreviewGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
  }

  function pointerToTerrain(event) {
    if (!raycaster || !pointerNDC || !terrain || !camera) return null;
    const rect = el.scene.getBoundingClientRect();
    pointerNDC.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObject(terrain, false);
    if (!hits.length) return null;
    const p = hits[0].point;
    return {
      u: clamp01(p.x / SIZE + 0.5),
      v: clamp01(p.z / SIZE + 0.5),
      x: p.x,
      y: p.y,
      z: p.z
    };
  }

  function showRoadPreview(points, valid = true) {
    clearDrawPreview();
    if (!drawPreviewGroup || points.length === 0) return;
    const color = valid ? 0x7dd3fc : 0xef4444;
    const positions = points.map((p) => new THREE.Vector3(
      (p.u - 0.5) * SIZE,
      heightAt(p.u, p.v) + 0.4,
      (p.v - 0.5) * SIZE
    ));
    const geo = new THREE.BufferGeometry().setFromPoints(positions);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      fog: false
    }));
    drawPreviewGroup.add(line);

    const dots = new THREE.Points(geo.clone(), new THREE.PointsMaterial({
      color,
      size: 1.0,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      fog: false
    }));
    drawPreviewGroup.add(dots);
    requestRender();
  }

  function showRectPreview(start, end, type, valid = true) {
    clearDrawPreview();
    if (!drawPreviewGroup) return;
    const u0 = Math.min(start.u, end.u);
    const u1 = Math.max(start.u, end.u);
    const v0 = Math.min(start.v, end.v);
    const v1 = Math.max(start.v, end.v);
    const pts = [
      {u: u0, v: v0}, {u: u1, v: v0}, {u: u1, v: v1}, {u: u0, v: v1}, {u: u0, v: v0}
    ].map((p) => new THREE.Vector3(
      (p.u - 0.5) * SIZE,
      heightAt(p.u, p.v) + 0.4,
      (p.v - 0.5) * SIZE
    ));
    const color = valid ? (type === 'agri' ? 0xfacc15 : 0xfb923c) : 0xef4444;
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      fog: false
    }));
    drawPreviewGroup.add(line);
    requestRender();
  }

  function syncDrawLayers() {
    state.layers.road = customFeatures.road.length > 0;
    state.layers.agri = customFeatures.agri.length > 0;
    state.layers.urban = customFeatures.urban.length > 0;
  }

  function rebuildAfterDraw() {
    state.source = 'custom';
    state.busy = null;
    state.transition = 0;
    state.projected = false;
    state.learned = false;
    state.riskVisible = false;
    state.learnProgress = 0;
    state.year = YEAR_HISTORY_END;
    state.historyDone = true;

    rebuildAllFeatures();
    if (hasLayers()) {
      buildHistory();
      state.historyBuilt = true;
    } else {
      deforYear.fill(0);
      state.historyBuilt = false;
    }

    updateWorldVisual();
    updateRiskPlane();
    updateUI();
    updateYearUI();
    requestRender();
  }

  function startDrawing() {
    if (state.step !== 2) return;
    if (state.source !== 'custom') {
      customFeatures.road.length = 0;
      customFeatures.agri.length = 0;
      customFeatures.urban.length = 0;
      drawStack.length = 0;
      state.layers = {road: false, agri: false, urban: false};
    } else {
      syncDrawLayers();
    }

    state.source = 'custom';
    state.drawMode = true;
    state.drawTool = 'road';
    state.drawError = null;
    window.clearTimeout(drawErrorTimer);
    drawStroke = null;
    clearDrawPreview();
    if (controls) controls.enabled = false;
    rebuildAfterDraw();
    window.scrollTo({top: 0, behavior: reduceMotion ? 'auto' : 'smooth'});
  }

  function useExample() {
    state.source = 'example';
    state.drawMode = false;
    state.drawTool = 'road';
    drawStroke = null;
    clearDrawPreview();
    if (controls) controls.enabled = true;
    state.layers = {road: true, agri: true, urban: true};
    state.busy = null;
    state.transition = 0;
    state.projected = false;
    state.learned = false;
    state.riskVisible = false;
    state.learnProgress = 0;
    state.year = YEAR_HISTORY_END;
    state.historyDone = true;

    rebuildAllFeatures();
    buildHistory();
    state.historyBuilt = true;

    updateWorldVisual();
    updateRiskPlane();
    updateUI();
    updateYearUI();
    requestRender();
    window.scrollTo({top: 0, behavior: reduceMotion ? 'auto' : 'smooth'});
  }

  function finishDrawing() {
    if (!state.drawMode) return;
    state.drawMode = false;
    drawStroke = null;
    clearDrawPreview();
    if (controls) controls.enabled = true;
    state.busy = null;
    state.transition = 0;
    state.projected = false;
    state.learned = false;
    state.riskVisible = false;
    state.learnProgress = 0;
    state.year = YEAR_HISTORY_END;
    state.historyDone = true;

    if (hasLayers()) {
      buildHistory();
      state.historyBuilt = true;
    } else {
      deforYear.fill(0);
      state.historyBuilt = false;
    }

    updateWorldVisual();
    updateRiskPlane();
    updateUI();
    updateYearUI();
    requestRender();
    window.scrollTo({top: 0, behavior: reduceMotion ? 'auto' : 'smooth'});
  }

  function undoDraw() {
    const last = drawStack.pop();
    if (!last) return;
    const arr = customFeatures[last.type];
    const idx = arr.indexOf(last.item);
    if (idx >= 0) arr.splice(idx, 1);
    syncDrawLayers();
    rebuildAfterDraw();
  }

  function clearDraw() {
    customFeatures.road.length = 0;
    customFeatures.agri.length = 0;
    customFeatures.urban.length = 0;
    drawStack.length = 0;
    state.layers = {road: false, agri: false, urban: false};
    drawStroke = null;
    clearDrawPreview();
    rebuildAfterDraw();
  }

  function setDrawTool(tool) {
    state.drawTool = tool;
    state.drawError = null;
    window.clearTimeout(drawErrorTimer);
    updateDrawButtons();
    updateStoryHint();
  }

  function beginDraw(event) {
    if (!state.drawMode || state.step !== 2) return;
    const p = pointerToTerrain(event);
    if (!p) return;
    event.preventDefault();
    try {
      el.scene.setPointerCapture(event.pointerId);
    } catch (err) { /* ignore */ }

    if (state.drawTool === 'road') {
      drawStroke = {type: 'road', points: [p]};
      showRoadPreview(drawStroke.points);
    } else {
      drawStroke = {type: state.drawTool, start: p, end: p};
      showRectPreview(p, p, state.drawTool);
    }
  }

  function moveDraw(event) {
    if (!drawStroke) return;
    const p = pointerToTerrain(event);
    if (!p) return;
    event.preventDefault();

    if (drawStroke.type === 'road') {
      const last = drawStroke.points[drawStroke.points.length - 1];
      if (Math.hypot(p.u - last.u, p.v - last.v) < 0.008) return;
      drawStroke.points.push(p);
      const pts = drawStroke.points.map((pt) => ({x: pt.u, y: pt.v}));
      showRoadPreview(drawStroke.points, canPlaceRoad(pts));
    } else {
      drawStroke.end = p;
      const item = rectFromStroke(drawStroke.start, drawStroke.end);
      showRectPreview(drawStroke.start, drawStroke.end, drawStroke.type, canPlaceRect(item));
    }
  }

  function endDraw(event) {
    if (!drawStroke) return;
    const stroke = drawStroke;
    drawStroke = null;
    clearDrawPreview();
    try {
      el.scene.releasePointerCapture(event.pointerId);
    } catch (err) { /* ignore */ }

    if (stroke.type === 'road') {
      if (stroke.points.length < 2) return;
      const pts = stroke.points.map((p) => ({x: p.u, y: p.v}));
      if (!canPlaceRoad(pts)) {
        setDrawError('Deixe uma margem entre a rodovia e as áreas.');
        return;
      }
      customFeatures.road.push(pts);
      state.layers.road = true;
      drawStack.push({type: 'road', item: pts});
    } else {
      const item = rectFromStroke(stroke.start, stroke.end);
      if (item.x1 - item.x0 < 0.02 || item.y1 - item.y0 < 0.02) return;
      if (!canPlaceRect(item)) {
        setDrawError('Deixe uma margem entre as pistas.');
        return;
      }
      customFeatures[stroke.type].push(item);
      state.layers[stroke.type] = true;
      drawStack.push({type: stroke.type, item});
    }

    rebuildAfterDraw();
  }

  function cancelDraw() {
    drawStroke = null;
    clearDrawPreview();
  }

  /* ============================================================
     Preparação do futuro
     ============================================================ */
  function prepareFuture() {
    computeRisk();
    updateRiskTexture();
    computeProjection();
    updateProjectionMarkers();
    state.transition = 0;
    state.projected = false;
    state.riskVisible = true;
    state.learnProgress = 1;
    updateWorldVisual();
    updateRiskPlane();
  }

  /* ============================================================
     Navegação
     ============================================================ */
  function goToStep(n) {
    if (n < 1 || n > 4) return;
    const prev = state.step;
    cancelAnim();

    if (state.drawMode) {
      state.drawMode = false;
      drawStroke = null;
      clearDrawPreview();
      if (controls) controls.enabled = true;
    }

    if ((n === 3 || n === 4) && state.source === 'custom' && !hasCustomFeatures()) {
      state.source = 'example';
      state.layers = {road: true, agri: false, urban: false};
      state.historyBuilt = false;
    }

    if (camTween) {
      camTween = null;
      if (controls) controls.enabled = true;
    }

    state.step = n;
    state.transition = 0;
    state.projected = false;
    state.busy = null;
    if (el.story) el.story.scrollTop = 0;

    if (n === 1) {
      state.year = YEAR_START;
      state.historyDone = false;
      state.learned = false;
      state.riskVisible = false;
      state.learnProgress = 0;
      state.historyBuilt = false;
      state.layers = {road: false, agri: false, urban: false};
      deforYear.fill(0);
      setCameraPreset('map');
    } else if (n === 2) {
      buildHistory();
      state.historyBuilt = true;
      state.year = YEAR_HISTORY_END;
      state.historyDone = true;
      state.learned = false;
      state.riskVisible = false;
      state.learnProgress = 0;
      setCameraPreset('map');
    } else if (n === 3) {
      if (!state.historyBuilt) {
        buildHistory();
        state.historyBuilt = true;
      }
      state.year = YEAR_HISTORY_END;
      state.historyDone = true;
      state.riskVisible = state.learned;
      state.learnProgress = state.learned ? 1 : 0;
      computeRisk();
      updateRiskTexture();
      setCameraPreset('risk');
    } else {
      if (!state.historyBuilt) {
        buildHistory();
        state.historyBuilt = true;
      }
      state.year = YEAR_HISTORY_END;
      state.historyDone = true;
      state.learned = true;
      state.riskVisible = true;
      state.learnProgress = 1;
      setCameraPreset('risk');
      prepareFuture();
    }

    updateFeatureVisibility();
    updateWorldVisual();
    updateRiskPlane();
    updateUI();
    updateYearUI();
    updateTransitionUI();
    requestRender();
    window.scrollTo({top: 0, behavior: reduceMotion ? 'auto' : 'smooth'});

    if (n === 4) {
      // Entrar no futuro já inicia a projeção e deixa a linha do tempo visível.
      playFuture();
    }
  }

  function playHistory() {
    if (state.step !== 2) return;
    if (!hasLayers()) {
      updateStoryHint();
      return;
    }
    if (state.year >= YEAR_HISTORY_END) state.year = YEAR_START;
    state.busy = 'history';
    state.historyDone = false;
    updateUI();
    updateYearUI();
    startAnim('history', 3600, state.year, YEAR_HISTORY_END, () => {
      state.year = YEAR_HISTORY_END;
      state.historyDone = true;
      state.busy = null;
      updateWorldVisual();
      updateUI();
      updateYearUI();
    });
  }

  function learn() {
    if (state.step !== 3) return;
    if (!hasLayers()) {
      updateStoryHint();
      return;
    }

    state.busy = 'learn';
    state.learned = false;
    state.riskVisible = false;
    state.learnProgress = 0;
    computeRisk();
    updateRiskTexture();
    updateRiskPlane();
    updateScanLine();
    updateUI();

    startAnim('learn', 2400, 0, 1, () => {
      state.learned = true;
      state.riskVisible = true;
      state.learnProgress = 1;
      state.busy = null;
      updateRiskPlane();
      updateScanLine();
      updateUI();

      // Depois de aprender, segue direto para o futuro: sem cliques extras.
      window.setTimeout(() => {
        if (state.step === 3 && state.learned && !state.busy) goToStep(4);
      }, 900);
    });
  }

  function playFuture() {
    if (state.step !== 4) return;
    if (state.busy) return;
    if (!hasLayers()) {
      updateStoryHint();
      return;
    }

    if (!state.projected || state.transition >= 0.99) {
      if (state.transition >= 0.99) {
        state.transition = 0;
        state.projected = false;
        updateWorldVisual();
        updateRiskPlane();
      }
    }

    state.busy = 'future';
    updateUI();
    startAnim('future', 5200, state.transition, 1, () => {
      state.transition = 1;
      state.projected = true;
      state.busy = null;
      updateWorldVisual();
      updateRiskPlane();
      updateUI();
    });
  }

  function triggerHero() {
    if (state.busy) return;
    if (state.step === 3) learn();
    else if (state.step === 4) playFuture();
  }

  function resetAll() {
    state.step = 1;
    state.year = YEAR_START;
    state.historyDone = false;
    state.learned = false;
    state.riskVisible = false;
    state.learnProgress = 0;
    state.transition = 0;
    state.projected = false;
    state.historyBuilt = false;
    state.source = 'example';
    state.drawMode = false;
    state.drawTool = 'road';
    state.layers = {road: false, agri: false, urban: false};
    state.busy = null;
    customFeatures.road.length = 0;
    customFeatures.agri.length = 0;
    customFeatures.urban.length = 0;
    drawStack.length = 0;
    drawStroke = null;
    clearDrawPreview();
    if (controls) controls.enabled = true;
    deforYear.fill(0);
    cancelAnim();
    if (camTween) {
      camTween = null;
      if (controls) controls.enabled = true;
    }
    rebuildAllFeatures();
    setCameraPreset('map');
    updateFeatureVisibility();
    updateWorldVisual();
    updateRiskPlane();
    updateUI();
    updateYearUI();
    requestRender();
    window.scrollTo({top: 0, behavior: reduceMotion ? 'auto' : 'smooth'});
  }

  /* ============================================================
     Eventos
     ============================================================ */
  el.stepPills.forEach((pill) => {
    pill.addEventListener('click', () => goToStep(Number(pill.dataset.step)));
  });

  el.prevBtn.addEventListener('click', () => goToStep(state.step - 1));
  el.nextBtn.addEventListener('click', () => {
    if (state.drawMode) {
      finishDrawing();
      return;
    }
    if (state.step === 4) resetAll();
    else goToStep(state.step + 1);
  });

  el.heroAction.addEventListener('click', triggerHero);
  el.historyPlay.addEventListener('click', playHistory);
  el.futurePlay.addEventListener('click', playFuture);
  el.resetBtn.addEventListener('click', resetAll);
  el.changeLayersBtn.addEventListener('click', () => goToStep(2));

  el.yearRange.addEventListener('input', () => {
    if (anim) {
      anim = null;
      state.busy = null;
    }
    state.year = Number(el.yearRange.value);
    state.historyDone = state.year >= YEAR_HISTORY_END;
    updateWorldVisual();
    updateYearUI();
    updateStoryHint();
    updateHero();
  });

  for (const btn of el.layerBtns) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.layer;
      state.layers[key] = !state.layers[key];
      updateFeatureVisibility();
      updateLayerButtons();

      if (state.step === 2 || state.step === 3) {
        state.year = YEAR_HISTORY_END;
        state.historyDone = true;
        if (!hasLayers()) {
          deforYear.fill(0);
          state.historyBuilt = false;
        } else {
          buildHistory();
          state.historyBuilt = true;
        }
      }

      if (state.step === 3) {
        computeRisk();
        updateRiskTexture();
        if (!hasLayers()) {
          state.riskVisible = false;
          state.learnProgress = 0;
          state.learned = false;
        } else if (state.learned) {
          state.riskVisible = true;
          state.learnProgress = 1;
        }
        updateRiskPlane();
      }

      updateWorldVisual();
      updateUI();
      updateYearUI();
      requestRender();
    });
  }

  el.transitionRange.addEventListener('input', () => {
    if (anim) {
      anim = null;
      state.busy = null;
    }
    state.transition = Number(el.transitionRange.value);
    state.projected = state.transition >= 0.99;
    updateWorldVisual();
    updateRiskPlane();
    syncFutureUI();
  });

  el.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  });

  window.addEventListener('keydown', (event) => {
    const tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (state.step < 4) goToStep(state.step + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (state.step > 1) goToStep(state.step - 1);
    } else if (event.key === ' ') {
      event.preventDefault();
      triggerHero();
    } else if (event.key.toLowerCase() === 'r') {
      resetAll();
    }
  });

  let resizeRaf = 0;
  const requestResize = () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(resizeRenderer);
  };
  const resizeObserver = new ResizeObserver(requestResize);
  resizeObserver.observe(document.getElementById('sceneWrap'));
  window.addEventListener('resize', requestResize);

  /* ============================================================
     Início
     ============================================================ */
  buildWorld();
  if (!initThree()) {
    // Cena 3D indisponível; a interface permanece visível.
  } else {
    resizeRenderer();
    goToStep(1);
    requestAnimationFrame(loop);
  }
})();
