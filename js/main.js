// UI wiring.
import { REGIONS, MISSION_TYPES, EQUIPMENT_OPTIONS, WEATHER, TIME_OF_DAY, START_STATES, INSTALL_PATH_STORE } from './data.js';
import { generateMission, allowedTypes, GenError } from './generator.js';
import { resolveIcao, nearestBase } from './osm.js';
import { createMap } from './map.js';
import { profileSvg } from './profile.js';
import { buildPln, fileSlug } from './pln.js';
import { buildKneeboard } from './kneeboard.js';
import { buildMissionHubJson, canExport, EXPORT_SUPPORT, installNote } from './export-mmh.js';
import { fmtLatLon } from './geo.js';
import * as store from './storage.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const state = {
  profiles: store.loadProfiles(),
  base: null,
  region: null,
  startTab: 'icao',
  lengthMode: 'time',
  difficulty: 'normal',
  mission: null,
  busy: false,
};

// ---------- setup ----------

function fillSelect(sel, items, value) {
  sel.innerHTML = items.map((i) => `<option value="${i.id}">${esc(i.label)}</option>`).join('');
  if (value != null && items.some((i) => i.id === value)) sel.value = value;
}

const profile = () => state.profiles.find((p) => p.id === $('sel-profile').value) || state.profiles[0];

function refreshProfiles(selectId) {
  fillSelect($('sel-profile'), state.profiles.map((p) => ({ id: p.id, label: p.name })), selectId);
  renderProfileEditor();
  refreshTypes();
}

function renderProfileEditor() {
  const p = profile();
  const eq = p.equipment;
  const tri = (k) => `<select data-eq="${k}">${['none', 'emulated', 'mmh'].map((v) => `<option value="${v}" ${eq[k] === v ? 'selected' : ''}>${{ none: 'none', emulated: 'simulated', mmh: 'Mission Hub compatible' }[v]}</option>`).join('')}</select>`;
  const chk = (k, l) => `<label class="check full"><input type="checkbox" data-eq="${k}" ${eq[k] ? 'checked' : ''}/> ${l}</label>`;
  $('profile-editor').innerHTML = `
    <label class="full">Name</label><input class="full" data-f="name" value="${esc(p.name)}"/>
    <div><label>Cruise (kt)</label><input type="number" data-f="cruiseKt" value="${p.cruiseKt}"/></div>
    <div><label>Endurance (min)</label><input type="number" data-f="enduranceMin" value="${p.enduranceMin}"/></div>
    ${p.category === 'heli' ? `<div><label>Hoist</label>${tri('hoist')}</div><div><label>Bucket</label>${tri('bucket')}</div>` : ''}
    ${p.category === 'heli' ? chk('hook', 'Cargo hook (sling)') : chk('scooper', 'Water scooper (firefighting)')}
    ${chk('searchlight', 'Searchlight')}
    ${chk('irCamera', 'IR / surveillance camera')}
    <button class="btn small full" id="btn-reset-profiles">Reset all profiles to defaults</button>`;
  $('profile-editor').querySelectorAll('[data-f],[data-eq]').forEach((el) => {
    el.addEventListener('change', () => {
      const pr = profile();
      if (el.dataset.f) pr[el.dataset.f] = el.type === 'number' ? Number(el.value) : el.value;
      else pr.equipment[el.dataset.eq] = el.type === 'checkbox' ? el.checked : el.value;
      store.saveProfiles(state.profiles);
      if (el.dataset.f === 'name') refreshProfiles(pr.id); else refreshTypes();
    });
  });
  $('btn-reset-profiles').onclick = () => { state.profiles = store.resetProfiles(); refreshProfiles(); };
}

function refreshTypes() {
  const ids = allowedTypes(profile(), $('sel-equip').value);
  const prev = $('sel-type').value;
  fillSelect($('sel-type'), [{ id: 'any', label: ids.length ? 'Any (random)' : '— none possible with this equipment —' }, ...ids.map((id) => ({ id, label: MISSION_TYPES[id].label }))], prev);
}

function setBase(base, region = null) {
  state.base = base;
  state.region = region;
  const el = $('base-display');
  if (!base) { el.textContent = 'No base selected'; el.classList.remove('set'); return; }
  el.classList.add('set');
  el.innerHTML = `<b>${esc(base.name)}</b>${base.icao ? ` (${esc(base.icao)})` : ''}<br><span class="muted">${fmtLatLon(base)}${region ? ' · ' + esc(region.name) : ''}</span>`;
  mapCtl.showBase(base);
  persist();
}

function status(msg, kind = '') {
  const el = $('status');
  el.textContent = msg || '';
  el.className = 'status ' + kind;
}

function setupSeg(id, key) {
  $(id).querySelectorAll('button').forEach((b) => {
    if (b.dataset.v === state[key]) { $(id).querySelectorAll('button').forEach((x) => x.classList.remove('active')); b.classList.add('active'); }
    b.onclick = () => {
      $(id).querySelectorAll('button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state[key] = b.dataset.v;
      if (key === 'lengthMode') $('inp-length').value = b.dataset.v === 'time' ? 45 : 60;
      persist();
    };
  });
}

function setupTabs(containerId, onChange) {
  const c = $(containerId);
  c.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      c.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      const scope = c.parentElement;
      scope.querySelectorAll(':scope > [data-body]').forEach((body) => body.classList.toggle('hidden', body.dataset.body !== b.dataset.tab));
      onChange && onChange(b.dataset.tab);
    };
  });
}

function persist() {
  store.saveSettings({
    profileId: $('sel-profile').value, equip: $('sel-equip').value, type: $('sel-type').value,
    length: Number($('inp-length').value), lengthMode: state.lengthMode, difficulty: state.difficulty,
    weather: $('sel-weather').value, time: $('sel-time').value, start: $('sel-start').value,
    base: state.base, regionId: state.region?.id || null, luckyBase: $('chk-lucky-base').checked,
  });
}

// ---------- generation ----------

async function run(lucky) {
  if (state.busy) return;
  const p = profile();
  const opts = {
    profile: p,
    base: state.base,
    region: state.region,
    type: $('sel-type').value,
    equipReq: $('sel-equip').value,
    lengthMode: state.lengthMode,
    lengthValue: Math.max(5, Number($('inp-length').value) || 45),
    difficulty: state.difficulty,
    weather: $('sel-weather').value,
    timeOfDay: $('sel-time').value,
    startState: $('sel-start').value,
    seed: $('inp-seed').value,
    lucky,
    luckyScope: lucky && $('chk-lucky-base').checked && state.base ? 'base' : 'regions',
  };
  state.busy = true;
  $('btn-generate').disabled = $('btn-lucky').disabled = true;
  try {
    const m = await generateMission(opts, (msg) => status(msg, 'busy'));
    state.mission = m;
    store.addHistory(m);
    if (lucky && opts.luckyScope === 'regions') setBase(m.base, REGIONS.find((r) => r.name === m.regionName) || null);
    render(m);
    status(`Mission ready · seed ${m.seed}`);
  } catch (e) {
    console.error(e);
    status(e instanceof GenError ? e.message : `Something went wrong: ${e.message}`, 'err');
  } finally {
    state.busy = false;
    $('btn-generate').disabled = $('btn-lucky').disabled = false;
    $('inp-seed').value = '';
  }
}

// ---------- rendering ----------

function render(m) {
  mapCtl.showMission(m);
  const b = m.briefing;
  $('briefing').className = '';
  $('briefing').innerHTML = `
    <div class="b-head">
      <div><div class="b-call">${esc(b.callsign)}</div><h2 class="b-title">${esc(b.title)}</h2></div>
      <div class="chips">
        <span class="chip">${esc(m.typeLabel)}</span>
        <span class="chip d-${m.difficulty}">${esc(m.difficultyLabel)}</span>
        ${m.regionName ? `<span class="chip">${esc(m.regionName)}</span>` : ''}
        <span class="chip">seed ${esc(m.seed)}</span>
      </div>
    </div>
    <div class="b-grid">
      <div>
        <p>${esc(b.situation)}</p>
        <h4>Tasks</h4><ol>${b.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
        <h4>Notes</h4><ul>${b.notes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        <div id="export-note" class="muted"></div>
        ${m.warnings.length ? `<div class="warn-box">⚠ ${m.warnings.map(esc).join('<br>⚠ ')}</div>` : ''}
      </div>
      <div>
        <h4>Numbers</h4>
        <div class="stat"><span>Estimated time</span><b>${m.estMinutes} min</b></div>
        <div class="stat"><span>Route distance</span><b>${m.routeNm} NM</b></div>
        <div class="stat"><span>Time limit</span><b>${m.timeLimitMin ? m.timeLimitMin + ' min' : 'none'}</b></div>
        <div class="stat"><span>Min. fuel</span><b>${m.fuelMin} min</b></div>
        <div class="stat"><span>Highest terrain</span><b>${m.maxTerrainFt.toLocaleString('en')} ft</b></div>
        <h4>Sim setup</h4><ul>${b.sim.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      </div>
    </div>`;
  const byId = Object.fromEntries(m.points.map((p) => [p.id, p]));
  $('legs').innerHTML = `
    <table class="legs"><tr><th>#</th><th>From</th><th>To</th><th>Bearing</th><th>NM</th><th>Min</th><th>Elev. (ft)</th><th>Position</th></tr>
    ${m.legs.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(byId[l.from].name)}</td><td>${esc(byId[l.to].name)}</td><td>${Math.round(l.brg)}°</td><td>${l.nm.toFixed(1)}</td><td>${Math.round(l.minutes)}</td><td>${byId[l.to].elevFt?.toLocaleString('en') ?? '–'}</td><td>${fmtLatLon(byId[l.to])}</td></tr>`).join('')}
    </table>
    <h4 class="muted" style="margin-top:16px">MISSION HUB LOGIC (preview of what the mission file will contain)</h4>
    <ol>${m.tasks.map((t) => `<li><b>${esc(t.kind)}</b> – ${esc(t.label)}${t.scene ? ` · scene "${esc(t.scene)}"` : ''}${t.spawnRadiusM != null ? ` · spawn radius ${t.spawnRadiusM} m` : ''}${t.mode ? ` · ${esc(t.mode)}` : ''}</li>`).join('')}</ol>`;
  $('profile').innerHTML = profileSvg(m);
  $('btn-pln').disabled = false;
  $('btn-kneeboard').disabled = false;
  const support = EXPORT_SUPPORT[m.type];
  $('btn-json').disabled = !canExport(m);
  $('btn-zip').disabled = false;
  $('btn-zip').title = canExport(m) ? 'Mission file + .pln + kneeboard + install note' : '.pln + kneeboard (no Mission Hub file for this mission type yet)';
  $('btn-json').title = support === 'pending' ? 'Mission file for this type is coming soon (needs a Mission Hub sample file)'
    : !canExport(m) ? 'Needs a Mission Hub-compatible bucket – set the profile to "Mission Hub compatible"'
    : support === 'experimental' ? 'Experimental: built from the Miltech docs, not yet verified in the sim – please test' : 'Download the Mission Hub mission file';
  $('export-note').innerHTML = support === 'pending' ? '⏳ Mission Hub file export for this mission type is coming soon – .pln and kneeboard are available.'
    : !canExport(m) ? '⚠ No mission file: the simulated bucket cannot be expressed in Mission Hub yet.'
    : support === 'experimental' ? '🧪 Mission file is experimental for this type (built from the Miltech docs, not yet tested in the sim).' : '';
  renderHistory();
}

function renderHistory() {
  const h = store.loadHistory();
  if (!h.length) { $('history').innerHTML = '<p class="muted">No missions yet.</p>'; return; }
  $('history').innerHTML = h.map((m) => `
    <div class="hist-item" data-id="${m.id}">
      <input type="checkbox" title="Flown" data-act="flown" ${m.flown ? 'checked' : ''}/>
      <div class="t">${esc(m.briefing.title)}<small>${new Date(m.createdAt).toLocaleString()} · ${esc(m.base.name)} · ${esc(m.difficultyLabel)} · ${m.estMinutes} min · seed ${esc(m.seed)}${m.flown ? ' · ✔ flown' : ''}</small></div>
      <button class="btn small" data-act="load">Open</button>
      <button class="btn small" data-act="del">✕</button>
    </div>`).join('');
  $('history').querySelectorAll('.hist-item').forEach((row) => {
    const id = row.dataset.id;
    row.querySelector('[data-act=load]').onclick = () => { state.mission = store.loadHistory().find((x) => x.id === id); render(state.mission); };
    row.querySelector('[data-act=del]').onclick = () => { store.deleteHistory(id); renderHistory(); };
    row.querySelector('[data-act=flown]').onchange = (e) => { store.updateHistory(id, { flown: e.target.checked }); renderHistory(); };
  });
}

function renderInstall() {
  $('install').innerHTML = `
    <h3>Installing a mission (MSFS 2024, Microsoft Store version)</h3>
    <ol>
      <li>Download the mission file (<b>⬇ Mission file</b>).</li>
      <li>Press <b>Win + R</b>, paste the path below and press Enter:</li>
    </ol>
    <code class="path" id="install-path">${esc(INSTALL_PATH_STORE)}</code>
    <button class="btn small" id="btn-copy-path">Copy path</button>
    <ol start="3">
      <li>Move the downloaded <code>.json</code> into that folder.</li>
      <li>In the sim: open Mission Hub from the toolbar → <b>My Missions</b> → pick the mission.</li>
      <li>Optional: load the <b>.pln</b> in the World Map for GPS guidance and print the <b>Kneeboard</b>.</li>
    </ol>
    <p class="muted">Mission files are available for HEMS, hoist SAR, landable SAR and cargo; recon and firefighting are experimental (built from the Miltech docs); sling load follows once a Mission Hub sample file is in.</p>`;
  $('btn-copy-path').onclick = async () => {
    try { await navigator.clipboard.writeText(INSTALL_PATH_STORE); $('btn-copy-path').textContent = 'Copied ✔'; } catch { /* ignore */ }
  };
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- init ----------

const mapCtl = createMap($('map'), async (p) => {
  if (state.startTab !== 'map' || state.busy) return;
  status('Looking for a heliport or airfield nearby…', 'busy');
  try {
    const b = await nearestBase(p);
    setBase(b || { icao: null, name: 'Field base', lat: p.lat, lon: p.lon });
    status(b ? `Base set: ${b.name}` : 'No heliport/airfield within 15 km – using the clicked spot as a field base.');
  } catch (e) {
    setBase({ icao: null, name: 'Field base', lat: p.lat, lon: p.lon });
    status('Map lookup failed – using the clicked spot as a field base.', 'err');
  }
});

function init() {
  const s = store.loadSettings();
  fillSelect($('sel-equip'), EQUIPMENT_OPTIONS, s.equip);
  refreshProfiles(s.profileId);
  if (s.type) { $('sel-type').value = s.type; if (!$('sel-type').value) $('sel-type').value = 'any'; }
  fillSelect($('sel-region'), [{ id: '', label: '— choose a region —' }, ...REGIONS.map((r) => ({ id: r.id, label: `${r.name} (${r.base.icao})` }))], s.regionId || '');
  fillSelect($('sel-weather'), WEATHER, s.weather || 'live');
  fillSelect($('sel-time'), TIME_OF_DAY, s.time || 'auto');
  fillSelect($('sel-start'), START_STATES, s.start || 'cold');
  if (s.length) $('inp-length').value = s.length;
  if (s.lengthMode) state.lengthMode = s.lengthMode;
  if (s.difficulty) state.difficulty = s.difficulty;
  $('chk-lucky-base').checked = !!s.luckyBase;
  setupSeg('seg-length', 'lengthMode');
  setupSeg('seg-diff', 'difficulty');
  setupTabs('start-tabs', (t) => { state.startTab = t; });
  setupTabs('panel-tabs', () => setTimeout(() => mapCtl.invalidate(), 50));
  if (s.base) setBase(s.base, REGIONS.find((r) => r.id === s.regionId) || null);

  $('sel-profile').onchange = () => { renderProfileEditor(); refreshTypes(); persist(); };
  $('sel-equip').onchange = () => { refreshTypes(); persist(); };
  ['sel-type', 'sel-weather', 'sel-time', 'sel-start', 'inp-length', 'chk-lucky-base'].forEach((id) => $(id).addEventListener('change', persist));
  $('sel-region').onchange = () => {
    const r = REGIONS.find((x) => x.id === $('sel-region').value);
    if (r) setBase({ ...r.base }, r);
  };
  const findIcao = async () => {
    const code = $('inp-icao').value.trim().toUpperCase();
    if (!code) return;
    const known = REGIONS.find((r) => r.base.icao === code);
    if (known) { setBase({ ...known.base }, known); status(`Base set: ${known.base.name}`); return; }
    status(`Looking up ${code}…`, 'busy');
    try {
      const b = await resolveIcao(code);
      if (b) { setBase(b); status(`Base set: ${b.name}`); } else status(`${code} not found in OpenStreetMap.`, 'err');
    } catch (e) { status(e.message, 'err'); }
  };
  $('btn-icao').onclick = findIcao;
  $('inp-icao').addEventListener('keydown', (e) => { if (e.key === 'Enter') findIcao(); });

  $('btn-generate').onclick = () => run(false);
  $('btn-lucky').onclick = () => run(true);
  $('btn-pln').onclick = () => state.mission && download(fileSlug(state.mission) + '.pln', buildPln(state.mission), 'application/xml');
  $('btn-kneeboard').onclick = () => {
    if (!state.mission) return;
    const html = buildKneeboard(state.mission);
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); } else download(fileSlug(state.mission) + '_kneeboard.html', html, 'text/html');
  };
  $('btn-json').onclick = () => {
    if (!state.mission) return;
    try {
      download(fileSlug(state.mission) + '.json', JSON.stringify(buildMissionHubJson(state.mission), null, 2), 'application/json');
    } catch (e) { status(e.message, 'err'); }
  };
  $('btn-zip').onclick = async () => {
    const m = state.mission;
    if (!m) return;
    try {
      const slug = fileSlug(m);
      if (!window.JSZip) throw new Error('ZIP library could not be loaded (check the internet connection) – use the single download buttons instead.');
      const zip = new window.JSZip();
      if (canExport(m)) zip.file(slug + '.json', JSON.stringify(buildMissionHubJson(m), null, 2));
      zip.file(slug + '.pln', buildPln(m));
      zip.file(slug + '_kneeboard.html', buildKneeboard(m));
      zip.file('INSTALL.txt', installNote(m, slug + '.json').replace(/\n/g, '\r\n'));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = slug + '.zip'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { status(e.message, 'err'); }
  };
  renderHistory();
  renderInstall();
}

init();
