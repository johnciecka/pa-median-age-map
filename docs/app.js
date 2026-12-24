import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';

// =========================================================================
// CONFIG — To upgrade when 2021–2025 ACS 5-year estimates release
// (scheduled for Thursday, Jan. 21, 2027), drop the new GeoJSON into
// docs/data/ and update DATA_URL + ACS_LABEL below.
// =========================================================================
const DATA_URL = './data/pa_tracts_2024.geojson';
const ACS_LABEL = 'ACS 2020–2024 5-Year (Table B01002) • Census Tracts';
const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const SOURCE_ID = 'pa-tracts';
const FILL_LAYER_ID = 'pa-tracts-fill';
const LINE_LAYER_ID = 'pa-tracts-line';

// Pennsylvania fallback bounding box [west, south, east, north]
const PA_FALLBACK_BOUNDS = [
  [-80.52, 39.72],
  [-74.69, 42.27]
];

// Color ramps matching the original Greater Philadelphia map
const AGE_BINS = [
  { max: 28,       color: '#1d4e89', label: 'Under 28' },
  { max: 33,       color: '#2b8cbe', label: '28 – 32.9' },
  { max: 38,       color: '#74c476', label: '33 – 37.9' },
  { max: 43,       color: '#f6e896', label: '38 – 42.9' },
  { max: 48,       color: '#fdae61', label: '43 – 47.9' },
  { max: 53,       color: '#e6613b', label: '48 – 52.9' },
  { max: Infinity, color: '#9e2a47', label: '53+' }
];

const GAP_BINS = [
  { max: -3,       color: '#2166ac', label: '< -3 yrs (M older)' },
  { max: -1,       color: '#67a9cf', label: '-3 to -1 yrs' },
  { max: 1,        color: '#f7f7f7', label: '-1 to +1 yr' },
  { max: 3,        color: '#fddbc7', label: '+1 to +3 yrs' },
  { max: 6,        color: '#ef8a62', label: '+3 to +6 yrs' },
  { max: Infinity, color: '#b2182b', label: '+6+ yrs (F older)' }
];

const NO_DATA_COLOR = '#d5dae1';

// State
let map = null;
let currentFC = null;
let featureById = new Map();
let boundsById = new Map();
let countyBounds = new Map();
let fullBounds = null;
let hoveredId = null;
let selectedId = null;
let youngestId = null;
let oldestId = null;
let sourceReady = false;

// DOM refs
const appEl = document.getElementById('app');
const subtitleEl = document.getElementById('dataset-subtitle');
const statusEl = document.getElementById('status');
const metricEl = document.getElementById('metric-select');
const countyEl = document.getElementById('county-select');
const minPopEl = document.getElementById('min-pop');
const minPopVal = document.getElementById('min-pop-val');
const maxMoeEl = document.getElementById('max-moe');
const maxMoeVal = document.getElementById('max-moe-val');
const fadeMoeEl = document.getElementById('toggle-fade-moe');
const opacityEl = document.getElementById('opacity-slider');
const opacityVal = document.getElementById('opacity-val');
const searchEl = document.getElementById('search-input');
const searchResultsEl = document.getElementById('search-results');
const statsTitleEl = document.getElementById('stats-title');
const hoverCardEl = document.getElementById('hover-card');
const legendEl = document.getElementById('map-legend');
const btnResetEl = document.getElementById('btn-reset-view');
const btnToggleSidebarEl = document.getElementById('btn-toggle-sidebar');
const fileInputEl = document.getElementById('geojson-file');

subtitleEl.textContent = ACS_LABEL;

// =========================================================================
// Helpers
// =========================================================================
function setStatus(kind, msg) {
  statusEl.className = kind;
  statusEl.textContent = msg;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function cleanNum(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= -6666666) return null;
  return n;
}

function extendBoundsFromCoords(coords, b) {
  if (!Array.isArray(coords) || coords.length === 0) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lon = coords[0];
    const lat = coords[1];
    if (lon < b[0]) b[0] = lon;
    if (lat < b[1]) b[1] = lat;
    if (lon > b[2]) b[2] = lon;
    if (lat > b[3]) b[3] = lat;
    return;
  }
  for (const item of coords) {
    extendBoundsFromCoords(item, b);
  }
}

function computeGeometryBounds(geometry) {
  if (!geometry || !geometry.coordinates) return null;
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  extendBoundsFromCoords(geometry.coordinates, b);
  if (!Number.isFinite(b[0])) return null;
  return [[b[0], b[1]], [b[2], b[3]]];
}

function mergeBounds(target, add) {
  if (!add) return target;
  if (!target) return [[add[0][0], add[0][1]], [add[1][0], add[1][1]]];
  if (add[0][0] < target[0][0]) target[0][0] = add[0][0];
  if (add[0][1] < target[0][1]) target[0][1] = add[0][1];
  if (add[1][0] > target[1][0]) target[1][0] = add[1][0];
  if (add[1][1] > target[1][1]) target[1][1] = add[1][1];
  return target;
}

// Normalizes properties from build_pa_age_geojson.R (and accepts legacy camelCase)
function normalizeFeatureCollection(rawFC) {
  if (!rawFC || !Array.isArray(rawFC.features)) {
    throw new Error('File is not a valid GeoJSON FeatureCollection.');
  }

  featureById = new Map();
  boundsById = new Map();
  countyBounds = new Map();
  fullBounds = null;

  const countiesSet = new Set();
  const features = [];

  for (let i = 0; i < rawFC.features.length; i++) {
    const f = rawFC.features[i];
    if (!f || !f.geometry) continue;
    const p = f.properties || {};

    const geoid = String(p.GEOID ?? p.geoid ?? i);
    const countyRaw = p.county ?? p.countyLabel ?? '';
    const county = String(countyRaw).replace(/,\s*PA$/i, '').trim();
    const displayName = String(p.display_name ?? p.displayName ?? p.NAME ?? `Tract ${geoid}`);
    const municipality = p.municipality ? String(p.municipality).trim() : '';

    const median_age = cleanNum(p.median_age ?? p.medianAge);
    const median_age_moe = cleanNum(p.median_age_moe ?? p.moe);
    const male_med_age = cleanNum(p.male_med_age ?? p.maleAge);
    const male_moe = cleanNum(p.male_moe ?? p.maleMoe);
    const female_med_age = cleanNum(p.female_med_age ?? p.femaleAge);
    const female_moe = cleanNum(p.female_moe ?? p.femaleMoe);
    const total_pop = cleanNum(p.total_pop ?? p.pop);

    let age_gap_f_minus_m = cleanNum(p.age_gap_f_minus_m);
    if (age_gap_f_minus_m === null && female_med_age !== null && male_med_age !== null) {
      age_gap_f_minus_m = Number((female_med_age - male_med_age).toFixed(1));
    }

    const norm = {
      type: 'Feature',
      id: i,
      geometry: f.geometry,
      properties: {
        GEOID: geoid,
        display_name: displayName,
        county,
        municipality,
        median_age,
        median_age_moe,
        male_med_age,
        male_moe,
        female_med_age,
        female_moe,
        age_gap_f_minus_m,
        total_pop
      }
    };

    features.push(norm);
    featureById.set(i, norm);

    const b = computeGeometryBounds(norm.geometry);
    if (b) {
      boundsById.set(i, b);
      fullBounds = mergeBounds(fullBounds, b);
      if (county) {
        countiesSet.add(county);
        countyBounds.set(county, mergeBounds(countyBounds.get(county) || null, b));
      }
    }
  }

  populateCountySelect(Array.from(countiesSet).sort((a, b) => a.localeCompare(b)));

  return {
    type: 'FeatureCollection',
    features
  };
}

function populateCountySelect(counties) {
  const prev = countyEl.value;
  countyEl.innerHTML = `<option value="">All Pennsylvania (${counties.length} ${counties.length === 1 ? 'county' : 'counties'})</option>`;
  for (const c of counties) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    countyEl.appendChild(opt);
  }
  if (counties.includes(prev)) {
    countyEl.value = prev;
  } else {
    countyEl.value = '';
  }
}

// =========================================================================
// MapLibre Style Expressions (GPU-accelerated filtering & coloring)
// =========================================================================
function buildColorExpression() {
  const metric = metricEl.value;
  const minPop = Number(minPopEl.value);

  const hasVal = ['!=', ['get', metric], null];
  const tooSmall = [
    'all',
    ['!=', ['get', 'total_pop'], null],
    ['<', ['coalesce', ['get', 'total_pop'], 999999999], minPop]
  ];

  const stepExpr = metric === 'age_gap_f_minus_m'
    ? [
        'step',
        ['coalesce', ['get', metric], -9999],
        '#2166ac',
        -3, '#67a9cf',
        -1, '#f7f7f7',
         1, '#fddbc7',
         3, '#ef8a62',
         6, '#b2182b'
      ]
    : [
        'step',
        ['coalesce', ['get', metric], -9999],
        '#1d4e89',
        28, '#2b8cbe',
        33, '#74c476',
        38, '#f6e896',
        43, '#fdae61',
        48, '#e6613b',
        53, '#9e2a47'
      ];

  return [
    'case',
    ['any', ['!', hasVal], tooSmall],
    NO_DATA_COLOR,
    stepExpr
  ];
}

function buildOpacityExpression() {
  const metric = metricEl.value;
  const minPop = Number(minPopEl.value);
  const maxMoe = Number(maxMoeEl.value);
  const fadeMoe = fadeMoeEl.checked;
  const baseOpacity = Number(opacityEl.value) / 100;
  const focusCounty = countyEl.value;

  const tooSmall = [
    'all',
    ['!=', ['get', 'total_pop'], null],
    ['<', ['coalesce', ['get', 'total_pop'], 999999999], minPop]
  ];

  const hasVal = ['!=', ['get', metric], null];
  const highMoe = [
    'all',
    ['!=', ['get', 'median_age_moe'], null],
    ['>', ['coalesce', ['get', 'median_age_moe'], -1], maxMoe]
  ];

  const activeOpacity = fadeMoe
    ? ['case', ['all', highMoe, hasVal], baseOpacity * 0.42, baseOpacity]
    : baseOpacity;

  if (focusCounty) {
    return [
      'case',
      ['!=', ['get', 'county'], focusCounty],
      0.09,
      tooSmall,
      0.16,
      activeOpacity
    ];
  }
  return [
    'case',
    tooSmall,
    0.16,
    activeOpacity
  ];
}

function buildLineColorExpression() {
  const maxMoe = Number(maxMoeEl.value);
  const fadeMoe = fadeMoeEl.checked;
  const minPop = Number(minPopEl.value);

  const tooSmall = [
    'all',
    ['!=', ['get', 'total_pop'], null],
    ['<', ['coalesce', ['get', 'total_pop'], 999999999], minPop]
  ];
  const highMoe = [
    'all',
    ['!=', ['get', 'median_age_moe'], null],
    ['>', ['coalesce', ['get', 'median_age_moe'], -1], maxMoe]
  ];

  return [
    'case',
    ['boolean', ['feature-state', 'selected'], false], '#0f172a',
    ['boolean', ['feature-state', 'hover'], false], '#111827',
    fadeMoe
      ? ['case', ['all', highMoe, ['!', tooSmall]], '#475467', 'rgba(255,255,255,0.75)']
      : 'rgba(255,255,255,0.75)'
  ];
}

function buildLineWidthExpression() {
  return [
    'case',
    ['boolean', ['feature-state', 'selected'], false], 2.5,
    ['boolean', ['feature-state', 'hover'], false], 1.8,
    ['interpolate', ['linear'], ['zoom'], 6, 0.25, 10, 0.55, 14, 1.0]
  ];
}

function applyStyles() {
  minPopVal.textContent = Number(minPopEl.value).toLocaleString();
  maxMoeVal.textContent = `±${maxMoeEl.value} yrs`;
  opacityVal.textContent = `${opacityEl.value}%`;

  if (map && sourceReady && map.getLayer(FILL_LAYER_ID)) {
    map.setPaintProperty(FILL_LAYER_ID, 'fill-color', buildColorExpression());
    map.setPaintProperty(FILL_LAYER_ID, 'fill-opacity', buildOpacityExpression());
    map.setPaintProperty(LINE_LAYER_ID, 'line-color', buildLineColorExpression());
    map.setPaintProperty(LINE_LAYER_ID, 'line-width', buildLineWidthExpression());
  }

  renderLegend();
  updateSummaryStats();

  if (selectedId !== null && featureById.has(selectedId)) {
    renderInfoCard(featureById.get(selectedId).properties, true);
  } else if (hoveredId !== null && featureById.has(hoveredId)) {
    renderInfoCard(featureById.get(hoveredId).properties, false);
  }
}

// =========================================================================
// Legend, Hover Card, & Summary Stats
// =========================================================================
function renderLegend() {
  const metric = metricEl.value;
  const bins = metric === 'age_gap_f_minus_m' ? GAP_BINS : AGE_BINS;
  const title = metric === 'age_gap_f_minus_m'
    ? 'Female − Male Age'
    : metric === 'male_med_age'
      ? 'Male Median Age (yrs)'
      : metric === 'female_med_age'
        ? 'Female Median Age (yrs)'
        : 'Median Age (yrs)';

  let html = `<div class="legend-title">${title}</div>`;
  for (const b of bins) {
    html += `<div class="legend-row"><span class="swatch" style="background:${b.color}"></span><span>${b.label}</span></div>`;
  }
  html += `<div class="legend-row"><span class="swatch" style="background:${NO_DATA_COLOR}"></span><span>No data / filtered</span></div>`;
  if (fadeMoeEl.checked) {
    html += `<div class="legend-note">Faded tracts: 90% MOE &gt; &plusmn;${maxMoeEl.value} yrs</div>`;
  }
  legendEl.innerHTML = html;
}

function resetInfoCard() {
  hoverCardEl.classList.remove('pinned');
  hoverCardEl.innerHTML = `
    <div class="hc-name">Hover any census tract</div>
    <div class="hc-meta">Click a tract to pin its details and zoom in.</div>
  `;
}

function renderInfoCard(props, isPinned) {
  const metric = metricEl.value;
  const activeVal = props[metric];

  let mainText = 'N/A';
  let moeText = 'Suppressed / unavailable';

  if (metric === 'age_gap_f_minus_m') {
    if (activeVal !== null) {
      const sign = activeVal > 0 ? '+' : '';
      mainText = `${sign}${activeVal.toFixed(1)} yrs`;
      moeText = activeVal > 0
        ? 'Female median higher'
        : activeVal < 0
          ? 'Male median higher'
          : 'Equal median';
    }
  } else if (activeVal !== null) {
    mainText = `${activeVal.toFixed(1)} yrs`;
    const moe = metric === 'male_med_age'
      ? props.male_moe
      : metric === 'female_med_age'
        ? props.female_moe
        : props.median_age_moe;
    moeText = moe !== null ? `±${moe.toFixed(1)} yrs (90% MOE)` : 'MOE unavailable';
  }

  const flags = [];
  if (props.total_pop !== null && props.total_pop < Number(minPopEl.value)) {
    flags.push(`Low pop (${props.total_pop.toLocaleString()})`);
  }
  if (props.median_age_moe !== null && props.median_age_moe > Number(maxMoeEl.value)) {
    flags.push(`High MOE (±${props.median_age_moe.toFixed(1)} yrs)`);
  }

  const metaParts = [];
  if (props.municipality) metaParts.push(props.municipality);
  if (props.county) metaParts.push(props.county);
  metaParts.push(`GEOID ${props.GEOID}`);

  hoverCardEl.classList.toggle('pinned', Boolean(isPinned));
  hoverCardEl.innerHTML = `
    ${isPinned ? '<div class="hc-pin-badge">Pinned · Esc to unpin</div>' : ''}
    <div class="hc-top">
      <div class="hc-name">${escapeHtml(props.display_name)}</div>
      ${isPinned ? '<button type="button" class="hc-unpin" id="btn-unpin" title="Unpin tract">&times;</button>' : ''}
    </div>
    <div class="hc-meta">${escapeHtml(metaParts.join(' • '))}</div>
    <div class="hc-main">${mainText}</div>
    <div class="hc-moe">${moeText}</div>
    <div class="hc-grid">
      <div><div class="lbl">Male Med.</div><div class="val">${props.male_med_age !== null ? props.male_med_age.toFixed(1) : '—'}</div></div>
      <div><div class="lbl">Female Med.</div><div class="val">${props.female_med_age !== null ? props.female_med_age.toFixed(1) : '—'}</div></div>
      <div><div class="lbl">Pop.</div><div class="val">${props.total_pop !== null ? props.total_pop.toLocaleString() : '—'}</div></div>
    </div>
    ${flags.length ? `<div class="hc-flag">${escapeHtml(flags.join(' · '))}</div>` : ''}
  `;

  if (isPinned) {
    const unpinBtn = document.getElementById('btn-unpin');
    if (unpinBtn) {
      unpinBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        clearSelection();
      });
    }
  }
}

function updateSummaryStats() {
  if (!currentFC || !currentFC.features.length) return;
  const minPop = Number(minPopEl.value);
  const metric = metricEl.value;
  const focusCounty = countyEl.value;

  statsTitleEl.textContent = focusCounty ? `3. ${focusCounty} Summary` : '3. Statewide Summary';

  let count = 0;
  let totalPop = 0;
  let suppressed = 0;
  const valid = [];

  for (const f of currentFC.features) {
    const p = f.properties;
    if (focusCounty && p.county !== focusCounty) continue;
    count += 1;
    if (p.total_pop !== null) totalPop += p.total_pop;

    const val = p[metric];
    if (val === null || (p.total_pop !== null && p.total_pop < minPop)) {
      suppressed += 1;
    } else {
      valid.push({ val, id: f.id, name: p.display_name });
    }
  }

  document.getElementById('stat-count').textContent = count.toLocaleString();
  document.getElementById('stat-suppressed').textContent = `Filtered / N/A: ${suppressed}`;
  document.getElementById('stat-pop').textContent = totalPop.toLocaleString();

  if (valid.length) {
    valid.sort((a, b) => a.val - b.val);
    const mid = valid[Math.floor(valid.length / 2)].val;
    const young = valid[0];
    const old = valid[valid.length - 1];

    youngestId = young.id;
    oldestId = old.id;

    document.getElementById('stat-median-of').textContent = `Midpoint: ${mid.toFixed(1)} yrs`;
    document.getElementById('stat-young').textContent = `${young.val.toFixed(1)} yrs`;
    document.getElementById('stat-young-name').textContent = young.name;
    document.getElementById('stat-old').textContent = `${old.val.toFixed(1)} yrs`;
    document.getElementById('stat-old-name').textContent = old.name;
  } else {
    youngestId = null;
    oldestId = null;
    document.getElementById('stat-median-of').textContent = 'Midpoint: —';
    document.getElementById('stat-young').textContent = '—';
    document.getElementById('stat-young-name').textContent = '—';
    document.getElementById('stat-old').textContent = '—';
    document.getElementById('stat-old-name').textContent = '—';
  }
}

// =========================================================================
// Feature State Selection / Hover
// =========================================================================
function setHovered(id) {
  if (!sourceReady || id === hoveredId) return;
  if (hoveredId !== null) {
    map.setFeatureState({ source: SOURCE_ID, id: hoveredId }, { hover: false });
  }
  hoveredId = id;
  if (hoveredId !== null) {
    map.setFeatureState({ source: SOURCE_ID, id: hoveredId }, { hover: true });
    if (selectedId === null && featureById.has(hoveredId)) {
      renderInfoCard(featureById.get(hoveredId).properties, false);
    }
  } else if (selectedId === null) {
    resetInfoCard();
  }
}

function clearSelection() {
  if (sourceReady && selectedId !== null) {
    map.setFeatureState({ source: SOURCE_ID, id: selectedId }, { selected: false });
  }
  selectedId = null;
  if (hoveredId !== null && featureById.has(hoveredId)) {
    renderInfoCard(featureById.get(hoveredId).properties, false);
  } else {
    resetInfoCard();
  }
}

function selectAndZoomToId(id) {
  if (!sourceReady || id === null || !featureById.has(id)) return;
  if (selectedId !== null) {
    map.setFeatureState({ source: SOURCE_ID, id: selectedId }, { selected: false });
  }
  selectedId = id;
  map.setFeatureState({ source: SOURCE_ID, id: selectedId }, { selected: true });
  renderInfoCard(featureById.get(id).properties, true);

  const b = boundsById.get(id);
  if (b) {
    map.fitBounds(b, { padding: 60, maxZoom: 13.5, duration: 650 });
  }
}

// =========================================================================
// Source & Layer Setup
// =========================================================================
function findFirstSymbolLayerId() {
  const layers = map.getStyle().layers || [];
  for (const layer of layers) {
    if (layer.type === 'symbol') return layer.id;
  }
  return undefined;
}

function mountGeoJSON(fc, shouldFit = true) {
  currentFC = fc;
  if (!map || !map.isStyleLoaded()) return;

  if (sourceReady && map.getSource(SOURCE_ID)) {
    if (hoveredId !== null) {
      map.setFeatureState({ source: SOURCE_ID, id: hoveredId }, { hover: false });
    }
    if (selectedId !== null) {
      map.setFeatureState({ source: SOURCE_ID, id: selectedId }, { selected: false });
    }
    hoveredId = null;
    selectedId = null;
    map.getSource(SOURCE_ID).setData(fc);
  } else {
    const firstSymbolId = findFirstSymbolLayerId();

    map.addSource(SOURCE_ID, {
      type: 'geojson',
      data: fc
    });

    map.addLayer(
      {
        id: FILL_LAYER_ID,
        type: 'fill',
        source: SOURCE_ID,
        paint: {
          'fill-color': buildColorExpression(),
          'fill-opacity': buildOpacityExpression()
        }
      },
      firstSymbolId
    );

    map.addLayer(
      {
        id: LINE_LAYER_ID,
        type: 'line',
        source: SOURCE_ID,
        paint: {
          'line-color': buildLineColorExpression(),
          'line-width': buildLineWidthExpression()
        }
      },
      firstSymbolId
    );

    sourceReady = true;

    map.on('mousemove', FILL_LAYER_ID, (e) => {
      if (!e.features || !e.features.length) return;
      map.getCanvas().style.cursor = 'pointer';
      setHovered(e.features[0].id);
    });

    map.on('mouseleave', FILL_LAYER_ID, () => {
      map.getCanvas().style.cursor = '';
      setHovered(null);
    });

    map.on('click', FILL_LAYER_ID, (e) => {
      if (!e.features || !e.features.length) return;
      const clickedId = e.features[0].id;
      if (clickedId === selectedId) {
        clearSelection();
      } else {
        selectAndZoomToId(clickedId);
      }
    });

    map.on('click', (e) => {
      const hits = map.queryRenderedFeatures(e.point, { layers: [FILL_LAYER_ID] });
      if (!hits.length && selectedId !== null) {
        clearSelection();
      }
    });
  }

  applyStyles();

  // Only auto-fit PA if the URL doesn't already specify a shared #zoom/lat/lng hash
  if (shouldFit && fullBounds && !window.location.hash) {
    map.fitBounds(fullBounds, { padding: 28, duration: 0 });
  }
}

async function fetchDefaultGeoJSON() {
  setStatus('info', 'Loading statewide Pennsylvania tracts...');
  try {
    const res = await fetch(DATA_URL);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} loading ${DATA_URL}`);
    }
    const raw = await res.json();
    const fc = normalizeFeatureCollection(raw);
    mountGeoJSON(fc, true);
    setStatus('ok', `Loaded ${fc.features.length.toLocaleString()} Pennsylvania census tracts.`);
  } catch (err) {
    const hint = window.location.protocol === 'file:'
      ? ' Open this folder with VS Code Live Server (or python -m http.server 8000) rather than double-clicking index.html.'
      : ` Copy C:\\maps\\output\\pa_tracts_2024.geojson into docs/data/pa_tracts_2024.geojson (or pick a file below to preview).`;
    setStatus('error', `Could not load tract data (${err.message}).${hint}`);
    console.error(err);
  }
}

// =========================================================================
// Initialize MapLibre GL JS Map
// =========================================================================
function initMap() {
  renderLegend();

  if (window.location.protocol === 'file:') {
    setStatus(
      'warn',
      'Opened via file://. Browsers block local fetch requests from file:// — use VS Code Live Server or a local HTTP server.'
    );
  }

  try {
    map = new maplibregl.Map({
      container: 'map',
      style: BASEMAP_STYLE,
      bounds: PA_FALLBACK_BOUNDS,
      fitBoundsOptions: { padding: 28 },
      hash: true,
      maxPitch: 0,
      dragRotate: false
    });
  } catch (err) {
    setStatus(
      'error',
      `Map could not initialize (WebGL2 is required in MapLibre GL JS v6): ${err.message}`
    );
    console.error(err);
    return;
  }

  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
  map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-left');

  map.on('error', (e) => {
    console.warn('MapLibre event error:', e && e.error ? e.error : e);
  });

  map.on('load', () => {
    fetchDefaultGeoJSON();
  });
}

// =========================================================================
// Event Listeners
// =========================================================================
metricEl.addEventListener('change', applyStyles);
minPopEl.addEventListener('input', applyStyles);
maxMoeEl.addEventListener('input', applyStyles);
fadeMoeEl.addEventListener('change', applyStyles);
opacityEl.addEventListener('input', applyStyles);

countyEl.addEventListener('change', () => {
  applyStyles();
  const c = countyEl.value;
  if (c && countyBounds.has(c)) {
    map.fitBounds(countyBounds.get(c), { padding: 42, duration: 600 });
  } else if (fullBounds) {
    map.fitBounds(fullBounds, { padding: 28, duration: 600 });
  }
});

btnResetEl.addEventListener('click', () => {
  countyEl.value = '';
  clearSelection();
  applyStyles();
  if (map) {
    map.fitBounds(fullBounds || PA_FALLBACK_BOUNDS, { padding: 28, duration: 600 });
  }
});

btnToggleSidebarEl.addEventListener('click', () => {
  const collapsed = appEl.classList.toggle('sidebar-collapsed');
  btnToggleSidebarEl.textContent = collapsed ? 'Show Panel' : 'Hide Panel';
  btnToggleSidebarEl.setAttribute('aria-expanded', String(!collapsed));
  setTimeout(() => {
    if (map) map.resize();
  }, 200);
});

document.getElementById('card-youngest').addEventListener('click', () => selectAndZoomToId(youngestId));
document.getElementById('card-oldest').addEventListener('click', () => selectAndZoomToId(oldestId));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selectedId !== null) {
    clearSelection();
  }
});

// Search box
searchEl.addEventListener('input', () => {
  const q = searchEl.value.trim().toLowerCase();
  searchResultsEl.innerHTML = '';
  if (!q || !currentFC) {
    searchResultsEl.style.display = 'none';
    return;
  }

  const metric = metricEl.value;
  const matches = [];
  for (const f of currentFC.features) {
    const p = f.properties;
    if (
      p.display_name.toLowerCase().includes(q) ||
      p.county.toLowerCase().includes(q) ||
      p.municipality.toLowerCase().includes(q) ||
      p.GEOID.includes(q)
    ) {
      matches.push(f);
      if (matches.length >= 25) break;
    }
  }

  if (!matches.length) {
    searchResultsEl.style.display = 'none';
    return;
  }

  for (const f of matches) {
    const p = f.properties;
    const item = document.createElement('div');
    item.className = 'search-item';
    item.setAttribute('role', 'option');
    const val = p[metric];
    const pill = val !== null
      ? (metric === 'age_gap_f_minus_m' && val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1))
      : '—';
    const sub = p.municipality ? `${p.municipality} · ${p.county}` : p.county;
    item.innerHTML = `
      <span>
        <strong>${escapeHtml(p.display_name)}</strong><br />
        <span class="sub-lbl">${escapeHtml(sub)}</span>
      </span>
      <span class="age-pill">${pill}</span>
    `;
    item.addEventListener('click', () => {
      if (countyEl.value && countyEl.value !== p.county) {
        countyEl.value = '';
        applyStyles();
      }
      selectAndZoomToId(f.id);
      searchResultsEl.style.display = 'none';
    });
    searchResultsEl.appendChild(item);
  }
  searchResultsEl.style.display = 'block';
});

document.addEventListener('click', (e) => {
  if (!searchEl.contains(e.target) && !searchResultsEl.contains(e.target)) {
    searchResultsEl.style.display = 'none';
  }
});

// Local GeoJSON override loader
fileInputEl.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const raw = JSON.parse(text);
    const fc = normalizeFeatureCollection(raw);
    countyEl.value = '';
    mountGeoJSON(fc, true);
    setStatus('ok', `Loaded ${fc.features.length.toLocaleString()} tracts from ${file.name}.`);
  } catch (err) {
    setStatus('error', `Could not read GeoJSON: ${err.message}`);
  }
});

initMap();
