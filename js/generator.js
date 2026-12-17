// Mission generator: turns settings into a mission model (points, tasks, legs,
// estimates, briefing). The Mission Hub JSON export maps from this model.
import { DIFFICULTY, MISSION_TYPES, REGIONS, WEATHER, ALLOWANCE } from './data.js';
import { makeRng, newSeed } from './rng.js';
import { distNm, bearing, destination, interpolate, mToFt, compass } from './geo.js';
import { findFeatures, nearestPlaceName, elevations, findSpawnSpot } from './osm.js';
import { writeBriefing } from './briefing.js';
import { cachedSpawn, cacheSpawn } from './storage.js';

export class GenError extends Error {}

// ---------- type filtering ----------

export function typeAllowed(typeId, profile) {
  const t = MISSION_TYPES[typeId];
  if (!t.categories.includes(profile.category)) return false;
  const eq = profile.equipment;
  for (const n of t.needs) {
    if (n === 'hoist' && eq.hoist === 'none') return false;
    if (n === 'hook' && !eq.hook) return false;
    if (n === 'firefighting') {
      if (profile.category === 'heli' && eq.bucket === 'none') return false;
      if (profile.category === 'plane' && !eq.scooper) return false;
    }
  }
  return true;
}

const EQUIP_TYPES = {
  hoist: ['sar_hoist'],
  bucket: ['fire'],
  hook: ['sling'],
  searchlight: ['sar_hoist', 'sar_land', 'hems', 'recon'],
  irCamera: ['recon'],
};

export function allowedTypes(profile, equipReq = 'any') {
  let ids = Object.keys(MISSION_TYPES).filter((id) => typeAllowed(id, profile));
  if (equipReq !== 'any') ids = ids.filter((id) => EQUIP_TYPES[equipReq].includes(id));
  return ids;
}

export function equipmentWarnings(profile, equipReq) {
  const eq = profile.equipment;
  const w = [];
  if (equipReq === 'hoist' && eq.hoist === 'emulated')
    w.push('This aircraft has no Mission Hub-compatible hoist – the hoist is simulated with a low hover over the scene.');
  if (equipReq === 'bucket' && eq.bucket === 'emulated')
    w.push('No Mission Hub-compatible bucket – fills and drops are simulated with hover/low-pass triggers.');
  if (equipReq === 'searchlight' && !eq.searchlight) w.push('This aircraft has no searchlight – night mission will be demanding.');
  if (equipReq === 'irCamera' && !eq.irCamera) w.push('This aircraft has no IR camera – targets must be found visually.');
  return w;
}

// ---------- helpers ----------

function southern(lat) { return lat < 0; }
function isWinter(lat, date = new Date()) {
  const m = date.getMonth() + 1;
  const north = [11, 12, 1, 2, 3, 4].includes(m);
  return southern(lat) ? !north : north;
}

// Returns [] when nothing found, null when the lookup itself failed.
async function findNear(kind, center, radiusM, filter = () => true) {
  try {
    const els = await findFeatures(kind, center, radiusM);
    return els.filter(filter);
  } catch (e) {
    console.warn(e);
    return null;
  }
}

// Search a feature of `kind` roughly `dNm` from base in a random direction.
async function findAtDistance(kind, base, dNm, rng, { filter = () => true, attempts = 5, minNm = 1.5 } = {}) {
  const startBrg = rng.range(0, 360);
  for (let i = 0; i < attempts; i++) {
    const brg = (startBrg + i * (360 / attempts) + rng.range(-20, 20)) % 360;
    const d = Math.max(minNm, dNm * rng.range(0.85, 1.1));
    const sample = destination(base, brg, d);
    const radius = Math.min(7000, Math.max(2500, d * 1852 * 0.25));
    const found = await findNear(kind, sample, radius, filter);
    if (found === null) throw new GenError('The OpenStreetMap servers are not responding right now – please try again in a minute.');
    const els = found.filter((e) => distNm(base, e) >= minNm);
    if (els.length) {
      // prefer elements close to the desired distance
      els.sort((a, b) => Math.abs(distNm(base, a) - dNm) - Math.abs(distNm(base, b) - dNm));
      const top = els.slice(0, Math.max(3, Math.ceil(els.length / 4)));
      return rng.pick(top);
    }
  }
  return null;
}

async function findHospital(scene, base, targetRemainingNm, rng) {
  for (const r of [25000, 50000, 90000]) {
    const els = await findNear('medical', scene, r);
    if (els === null) return null; // lookup failed → patient goes to base
    const hospitals = els.filter((e) => e.tags.amenity === 'hospital');
    const helipads = els.filter((e) => e.tags.aeroway === 'helipad');
    if (!hospitals.length) continue;
    const scored = hospitals.map((h) => {
      const pad = helipads
        .map((p) => ({ p, d: distNm(h, p) }))
        .filter((x) => x.d < 0.25)
        .sort((a, b) => a.d - b.d)[0];
      const spot = pad ? { lat: pad.p.lat, lon: pad.p.lon } : { lat: h.lat, lon: h.lon };
      const total = distNm(scene, spot) + distNm(spot, base);
      const score = Math.abs(total - targetRemainingNm) + (pad ? 0 : targetRemainingNm * 0.5 + 5) + rng.range(0, 2);
      return { h, pad: !!pad, spot, score };
    });
    scored.sort((a, b) => a.score - b.score);
    const best = scored[0];
    return {
      role: 'hospital',
      name: best.h.name || 'Hospital',
      lat: best.spot.lat,
      lon: best.spot.lon,
      helipad: best.pad,
      desc: best.pad ? 'Hospital helipad' : 'Hospital – no charted helipad, land at the nearest suitable open area',
    };
  }
  return null;
}

// Search area: the casualty sits at `scene` (a real trail/road/water point); the
// briefed area is centred somewhere else so it must be searched for. Mission Hub
// then spawns the casualty exactly at `victim` (Spawn Radius ≈ 1 m).
function searchArea(scene, spawnR, rng) {
  const victim = { lat: scene.lat, lon: scene.lon };
  if (!spawnR) return { center: scene, victim };
  const off = (rng.range(0.3, 0.75) * spawnR) / 1852;
  return { center: { ...scene, ...destination(victim, rng.range(0, 360), off) }, victim };
}

function pt(id, role, name, p, extra = {}) {
  return { id, role, name, lat: p.lat, lon: p.lon, ...extra };
}

// ---------- builders ----------
// Each builder gets ctx and returns { points, route, tasks, areas, story }.

async function buildHems(ctx) {
  const { base, rng, routeTarget } = ctx;
  const d = Math.max(3, routeTarget / 2.6);
  ctx.progress('Looking for an accident site on a real road…');
  const scene = await findAtDistance('road', base, d, rng);
  if (!scene) throw new GenError('No suitable road found in range – try another base or a longer mission.');
  ctx.progress('Looking for a hospital with helipad…');
  const remaining = routeTarget - distNm(base, scene);
  const hosp = await findHospital(scene, base, remaining, rng);
  const incident = rng.pick(['car vs. motorcycle collision', 'car off the road into a field', 'head-on collision between two cars', 'truck rollover', 'cyclist hit by a van', 'tractor accident on a farm road']);
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('scene', 'scene', 'Accident site', scene, { lz: true }),
  ];
  if (hosp) points.push(pt('hospital', 'hospital', hosp.name, hosp, { helipad: hosp.helipad, desc: hosp.desc }));
  const tasks = [
    { kind: 'land', at: 'scene', radiusM: 150, label: 'Land at the accident site', minutes: ALLOWANCE.landScene },
    hosp
      ? { kind: 'land', at: 'hospital', radiusM: 150, label: `Deliver the patient to ${hosp.name}`, minutes: ALLOWANCE.hospital }
      : { kind: 'land', at: 'base', radiusM: 300, label: 'Bring the patient back to base (ambulance waiting)', minutes: ALLOWANCE.hospital },
    { kind: 'land_final', at: 'base', radiusM: 300, label: 'Return to base', minutes: ALLOWANCE.takeoffLanding },
  ];
  return {
    points, tasks, areas: [],
    route: hosp ? ['base', 'scene', 'hospital', 'base'] : ['base', 'scene', 'base'],
    story: { incident, roadName: scene.tags?.name || null, hospital: hosp },
  };
}

const HOIST_SCENES = {
  water: () => ['Sinking Sail Boat', 'Sinking Fishing Ship'],
  piste: () => ['Skier Rescue'],
  cliff: () => ['Hiker Rescue'],
  road: () => ['Roadside Accident'],
};

async function buildSarHoist(ctx) {
  const { base, rng, routeTarget, diff, profile, region } = ctx;
  const d = Math.max(3, routeTarget / 2.6);
  const winter = isWinter(base.lat);
  let kinds = ['water', 'cliff', 'road'];
  if (winter && (!region || region.alpine)) kinds.unshift('piste');
  kinds = rng.shuffle(kinds);
  if (winter && kinds.includes('piste') && rng.chance(0.5)) kinds = ['piste', ...kinds.filter((k) => k !== 'piste')];
  let scene = null, kind = null;
  for (const k of kinds) {
    ctx.progress(`Looking for a ${k === 'water' ? 'lake or bay' : k === 'piste' ? 'ski slope' : k === 'cliff' ? 'cliff or ridge' : 'mountain road'}…`);
    try { scene = await findAtDistance(k, base, d, rng, { attempts: 3 }); } catch (e) { if (k === kinds[kinds.length - 1]) throw e; }
    if (scene) { kind = k; break; }
  }
  if (!scene) throw new GenError('No hoist scene (water, cliff, slope or road) found in range.');
  const sceneName = rng.pick(HOIST_SCENES[kind]());
  ctx.progress('Looking for a hospital…');
  const hosp = await findHospital(scene, base, routeTarget - distNm(base, scene), rng);
  const spawnR = Math.round(rng.range(...diff.spawnRadiusM) / 50) * 50;
  const emulated = profile.equipment.hoist !== 'mmh';
  // water scenes: keep the casualty on the open water centre point
  const { center, victim } = kind === 'water' ? { center: scene, victim: { lat: scene.lat, lon: scene.lon } } : searchArea(scene, spawnR, rng);
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('scene', 'scene', kind === 'water' ? (scene.name || 'Rescue area (water)') : 'Rescue scene', center),
  ];
  if (hosp) points.push(pt('hospital', 'hospital', hosp.name, hosp, { helipad: hosp.helipad, desc: hosp.desc }));
  const areas = spawnR > 0 ? [{ role: 'search', at: 'scene', radiusM: spawnR, label: 'Casualty somewhere in this area' }] : [];
  const tasks = [
    {
      kind: 'hoist', at: 'scene', mode: emulated ? 'emulated' : 'mmh', scene: sceneName,
      victim, spawnRadiusM: kind === 'water' ? spawnR : 0, showDirection: diff.showDirection, flare: diff.flare,
      // Fallback proven in Mission Hub files: land near the scene and wait (Landing Trigger + Timer).
      landAlternative: { radiusM: 300, waitS: 90 },
      label: emulated ? 'Find the casualty – no compatible hoist: land within 300 m of them and wait 90 s' : 'Find the casualty and hoist them aboard (or land within 300 m and wait 90 s)',
      minutes: ALLOWANCE.hoist + (spawnR / 1000) * ALLOWANCE.hoistSearchPerKm,
    },
    hosp
      ? { kind: 'land', at: 'hospital', radiusM: 150, label: `Fly the casualty to ${hosp.name}`, minutes: ALLOWANCE.hospital }
      : { kind: 'land', at: 'base', radiusM: 300, label: 'Bring the casualty back to base', minutes: ALLOWANCE.hospital },
    { kind: 'land_final', at: 'base', radiusM: 300, label: 'Return to base', minutes: ALLOWANCE.takeoffLanding },
  ];
  const victims = {
    'Sinking Sail Boat': 'a sailing yacht taking on water with two people aboard',
    'Sinking Fishing Ship': 'a small fishing boat capsizing, one crew member in the water',
    'Skier Rescue': 'an injured skier off-piste in steep terrain',
    'Hiker Rescue': 'a hiker who fell on a steep trail section and cannot move',
    'Roadside Accident': 'a car that left the road and slid down a steep embankment',
  };
  return {
    points, tasks, areas,
    route: hosp ? ['base', 'scene', 'hospital', 'base'] : ['base', 'scene', 'base'],
    story: { kind, sceneName, victim: victims[sceneName], hospital: hosp, emulated },
  };
}

async function buildSarLand(ctx) {
  const { base, rng, routeTarget, diff } = ctx;
  const d = Math.max(3, routeTarget / 2.6);
  ctx.progress('Looking for a hiking trail…');
  let scene = await findAtDistance('path', base, d, rng);
  if (!scene) scene = await findAtDistance('peak', base, d, rng);
  if (!scene) throw new GenError('No hiking trail found in range – try a mountain region.');
  ctx.progress('Looking for a hospital…');
  const hosp = await findHospital(scene, base, routeTarget - distNm(base, scene), rng);
  const spawnR = Math.round(rng.range(...diff.spawnRadiusM) / 50) * 50;
  const { center, victim } = searchArea(scene, spawnR, rng);
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('scene', 'scene', spawnR ? 'Hiker search area' : 'Injured hiker', center, { lz: true }),
  ];
  if (hosp) points.push(pt('hospital', 'hospital', hosp.name, hosp, { helipad: hosp.helipad, desc: hosp.desc }));
  const areas = spawnR > 0 ? [{ role: 'search', at: 'scene', radiusM: spawnR, label: 'Hiker last reported in this area' }] : [];
  const tasks = [
    { kind: 'sar_land', at: 'scene', victim, spawnRadiusM: spawnR, showDirection: diff.showDirection, flare: diff.flare,
      label: 'Find the hiker, land within 250 m and wait 90 s (no hoist)', minutes: ALLOWANCE.landScene + (spawnR / 1000) * ALLOWANCE.hoistSearchPerKm },
    hosp
      ? { kind: 'land', at: 'hospital', radiusM: 150, label: `Fly the patient to ${hosp.name}`, minutes: ALLOWANCE.hospital }
      : { kind: 'land', at: 'base', radiusM: 300, label: 'Bring the patient back to base', minutes: ALLOWANCE.hospital },
    { kind: 'land_final', at: 'base', radiusM: 300, label: 'Return to base', minutes: ALLOWANCE.takeoffLanding },
  ];
  const injury = rng.pick(['a twisted ankle', 'a suspected broken leg', 'exhaustion and hypothermia', 'a head injury after a fall', 'chest pain']);
  return {
    points, tasks, areas,
    route: hosp ? ['base', 'scene', 'hospital', 'base'] : ['base', 'scene', 'base'],
    story: { injury, trail: scene.tags?.name || null, hospital: hosp },
  };
}

async function buildFire(ctx) {
  const { base, rng, routeTarget, diff, profile } = ctx;
  const plane = profile.category === 'plane';
  const fires = rng.int(...diff.fires);
  const drops = plane ? Math.ceil(fires / 2) + 1 : Math.ceil(fires * 1.3);
  const wfGuess = plane ? 6 : 2.5;
  const d = Math.max(3, (routeTarget - drops * 2 * wfGuess) / 2);
  ctx.progress('Looking for a forest to set on fire…');
  const fire = await findAtDistance('forest', base, d, rng);
  if (!fire) throw new GenError('No forest found in range – try another region.');
  ctx.progress(plane ? 'Looking for a lake long enough to scoop…' : 'Looking for a lake to fill the bucket…');
  const waters = await findNear(plane ? 'bigWater' : 'water', fire, plane ? 40000 : 15000);
  if (waters === null) throw new GenError('The OpenStreetMap servers are not responding right now – please try again in a minute.');
  if (!waters.length) throw new GenError('No water source near the fire – try another region.');
  waters.sort((a, b) => distNm(a, fire) - distNm(b, fire));
  const minWf = plane ? 3 : 0.8;
  const water = waters.find((w) => distNm(w, fire) >= minWf) || waters[0];
  const wf = distNm(water, fire);
  const emulated = !plane && profile.equipment.bucket !== 'mmh';
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('water', 'water', water.name || 'Water source', water),
    pt('fire', 'fire', 'Fire area', fire),
  ];
  const spawnR = plane ? 1500 : 600;
  const areas = [{ role: 'fire', at: 'fire', radiusM: spawnR, label: `${fires} fire(s) in this area` }];
  const tasks = [
    {
      kind: 'firefight', at: 'fire', water: 'water', mode: plane ? 'mmh-scoop' : emulated ? 'emulated' : 'mmh',
      fires, spawnRadiusM: spawnR, drops,
      label: `Extinguish ${fires} fire${fires > 1 ? 's' : ''} (≈${drops} drops)`,
      emulation: emulated ? { fill: { maxAglFt: 30, durationS: 20 }, drop: { maxAglFt: 200, radiusM: spawnR } } : null,
      minutes: drops * (ALLOWANCE.fireCycle + (2 * wf * 60) / profile.cruiseKt),
    },
    { kind: 'land_final', at: 'base', radiusM: plane ? 2000 : 300, label: 'Return to base', minutes: ALLOWANCE.takeoffLanding },
  ];
  return {
    points, tasks, areas,
    route: ['base', 'water', 'fire', 'base'],
    routeNmExtra: (drops - 1) * 2 * wf,
    story: { fires, drops, waterName: water.name, forestName: fire.name, wfNm: wf, emulated, plane },
  };
}

const RECON_STORIES = [
  { match: (t) => t.landuse === 'quarry', what: 'Reports of illegal waste dumping at a quarry', target: 'unregistered truck' },
  { match: (t) => t.waterway === 'dam', what: 'Dam inspection after heavy rain – look for damage and debris', target: 'debris at the spillway' },
  { match: (t) => t.power === 'plant', what: 'Security patrol – intrusion alarm at a power station', target: 'intruder vehicle' },
  { match: (t) => /tower|mast/.test(t.man_made || ''), what: 'Storm damage survey of a transmitter mast and access road', target: 'fallen trees on the access road' },
  { match: (t) => /castle|ruins/.test(t.historic || ''), what: 'Missing tourist last seen near a historic site', target: 'missing person' },
  { match: (t) => t.landuse === 'landfill', what: 'Smoke reported over a landfill – fire watch', target: 'smoke source' },
  { match: (t) => t.aeroway === 'aerodrome', what: 'Suspicious aircraft activity reported at an airfield', target: 'suspicious aircraft' },
];

async function buildRecon(ctx) {
  const { base, rng, routeTarget, diff, profile } = ctx;
  const plane = profile.category === 'plane';
  const nTargets = { easy: 1, normal: 1, hard: 2, expert: 3 }[ctx.difficulty];
  const searchR = plane ? diff.searchRadiusM * 2 : diff.searchRadiusM;
  const d = Math.max(3, routeTarget / 2 - (searchR / 1852) * 1.5);
  ctx.progress('Looking for a reconnaissance target…');
  const feat = await findAtDistance('recon', base, d, rng);
  if (!feat) throw new GenError('No reconnaissance target found in range.');
  const story = RECON_STORIES.find((s) => s.match(feat.tags)) || { what: 'Search for a missing vehicle', target: 'missing vehicle' };
  const centerOffset = ctx.difficulty === 'easy' ? 0 : rng.range(0.2, 0.5) * searchR / 1852;
  const center = destination(feat, rng.range(0, 360), centerOffset);
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('area', 'area', 'Search area centre', center),
    pt('t1', 'target', feat.name || story.target, feat),
  ];
  for (let i = 2; i <= nTargets; i++) {
    const p = destination(center, rng.range(0, 360), rng.range(0.2, 0.9) * searchR / 1852);
    points.push(pt(`t${i}`, 'target', rng.pick(['second vehicle', 'person on foot', 'campfire', 'damaged fence', 'small boat']), p));
  }
  const maxAgl = plane ? 1500 : 500;
  const tasks = points.filter((p) => p.role === 'target').map((p) => ({
    kind: 'overflight', at: p.id, radiusM: plane ? 800 : 300, maxAglFt: maxAgl,
    label: `Locate and overfly: ${p.name} (below ${maxAgl} ft AGL)`, minutes: ALLOWANCE.reconPerTarget,
  }));
  tasks.push({ kind: 'land_final', at: 'base', radiusM: plane ? 2000 : 300, label: 'Return to base and report', minutes: ALLOWANCE.takeoffLanding });
  const route = ['base', 'area', ...points.filter((p) => p.role === 'target').map((p) => p.id), 'base'];
  return {
    points, tasks, route,
    areas: [{ role: 'search', at: 'area', radiusM: searchR, label: 'Search area' }],
    story: { what: story.what, target: story.target, featureName: feat.name, nTargets },
  };
}

async function buildSling(ctx) {
  const { base, rng, routeTarget, region } = ctx;
  const rotations = { easy: 1, normal: 1, hard: 2, expert: 2 }[ctx.difficulty];
  const loadType = ctx.difficulty === 'expert' || ctx.difficulty === 'hard' ? 'Double Pallet' : 'Single Pallet';
  const d = Math.max(2.5, routeTarget / (2 * rotations));
  ctx.progress('Looking for a sling-load destination (hut, mast or construction site)…');
  const drop = await findAtDistance('slingDrop', base, d, rng);
  if (!drop) throw new GenError('No sling destination found in range.');
  const pickup = destination(base, rng.range(0, 360), 0.25);
  const what = drop.tags.tourism ? 'Supplies for a mountain hut' : drop.tags.man_made ? 'Equipment for a transmitter mast' : drop.tags.amenity === 'shelter' ? 'Building material for a shelter' : 'Material for a construction site';
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('pickup', 'pickup', 'Load pickup', pickup),
    pt('drop', 'drop', drop.name || 'Drop zone', drop),
  ];
  const tasks = [];
  for (let r = 1; r <= rotations; r++) {
    tasks.push({ kind: 'sling', pickup: 'pickup', at: 'drop', loadType, rotation: r,
      label: `Rotation ${r}: hook up the ${loadType.toLowerCase()}, deliver to ${drop.name || 'the drop zone'}`, minutes: ALLOWANCE.slingHookup + ALLOWANCE.slingDrop });
  }
  tasks.push({ kind: 'land_final', at: 'base', radiusM: 300, label: 'Return to base', minutes: ALLOWANCE.takeoffLanding });
  const route = ['base', 'pickup'];
  for (let r = 1; r <= rotations; r++) route.push('drop', r < rotations ? 'pickup' : 'base');
  return { points, tasks, route, areas: [], story: { what, loadType, rotations, dropName: drop.name, alpine: region?.alpine } };
}

async function buildCargo(ctx) {
  const { base, rng, routeTarget } = ctx;
  ctx.progress('Looking for a destination airport…');
  const dest = await findAtDistance('airport', base, Math.max(15, routeTarget), rng, { minNm: 10, filter: (e) => e.tags.icao && e.tags.icao !== base.icao });
  if (!dest) throw new GenError('No destination airport found in range.');
  const cargo = rng.pick(['medical supplies', 'spare parts for a broken-down aircraft', 'mail and newspapers', 'fresh seafood', 'a donor organ (time-critical)', 'survey equipment']);
  const points = [
    pt('base', 'base', base.name, base, { icao: base.icao }),
    pt('dest', 'dest', dest.name || dest.tags.icao, dest, { icao: dest.tags.icao }),
  ];
  const tasks = [{ kind: 'land_final', at: 'dest', radiusM: 2500, label: `Deliver ${cargo} to ${dest.name || dest.tags.icao}`, minutes: ALLOWANCE.cargoGround }];
  return { points, tasks, route: ['base', 'dest'], areas: [], story: { cargo, destName: dest.name, destIcao: dest.tags.icao } };
}

const BUILDERS = { hems: buildHems, sar_hoist: buildSarHoist, sar_land: buildSarLand, fire: buildFire, recon: buildRecon, sling: buildSling, cargo: buildCargo };

// ---------- main ----------

export async function generateMission(opts, progress = () => {}) {
  const seed = (opts.seed || '').trim() || newSeed();
  const rng = makeRng(seed);
  const profile = opts.profile;

  // base / region
  let base = opts.base;
  let region = opts.region || null;
  if (opts.lucky && opts.luckyScope === 'regions') {
    region = rng.pick(REGIONS);
    base = { ...region.base };
  }
  if (!base) throw new GenError('Choose a start: enter an ICAO code, pick a region, or click on the map.');

  // difficulty
  let difficulty = opts.difficulty;
  if (opts.lucky || difficulty === 'random') difficulty = rng.pick(['easy', 'normal', 'normal', 'hard', 'hard', 'expert']);
  const diff = DIFFICULTY[difficulty];

  // type
  const allowed = allowedTypes(profile, opts.equipReq);
  if (!allowed.length) throw new GenError(`"${profile.name}" cannot fly any mission type that needs this equipment.`);
  let typeId = opts.type;
  if (opts.lucky || !typeId || typeId === 'any') typeId = rng.pick(allowed);
  if (!allowed.includes(typeId)) throw new GenError(`${MISSION_TYPES[typeId].label} is not possible with "${profile.name}" and the chosen equipment.`);

  // weather & time
  let weather = opts.weather;
  if (weather === 'random' || (opts.lucky && weather === 'live' && rng.chance(0.6))) {
    weather = rng.pick(WEATHER.filter((w) => !['live', 'random'].includes(w.id))).id;
  }
  if (weather === 'snow' && !isWinter(base.lat)) weather = 'rain';
  let timeOfDay = opts.timeOfDay;
  if (opts.equipReq === 'searchlight') timeOfDay = 'night';
  else if (timeOfDay === 'auto') {
    timeOfDay = rng.chance(diff.nightChance) ? 'night' : rng.pick(difficulty === 'easy' ? ['morning', 'noon'] : ['morning', 'noon', 'dusk']);
  }

  // length → route target in NM
  const typeAllowance = { hems: 14, sar_hoist: 16, sar_land: 14, fire: 12, recon: 10, sling: 12, cargo: 10 }[typeId];
  let routeTarget;
  if (opts.lengthMode === 'nm') routeTarget = opts.lengthValue;
  else routeTarget = Math.max(5, ((opts.lengthValue - typeAllowance) * profile.cruiseKt) / 60);

  // parking spot for the Mission Hub spawn (never the runway); cosmetic → capped wait
  // order: curated region data → earlier find (localStorage) → live OSM lookup
  const spawnKey = `${base.lat.toFixed(4)},${base.lon.toFixed(4)}|${profile.category}`;
  const preset = base.spawn || (base.icao && REGIONS.find((r) => r.base.icao === base.icao)?.base.spawn);
  let spawn = preset && profile.category in preset ? preset[profile.category] : cachedSpawn(spawnKey);
  if (spawn === undefined) {
    progress('Finding a parking spot at the base…');
    spawn = await Promise.race([
      findSpawnSpot(base, profile.category).catch((e) => { console.warn(e); return null; }),
      new Promise((r) => setTimeout(() => r(null), 25000)),
    ]);
    if (spawn) cacheSpawn(spawnKey, spawn);
  }

  const ctx = { base, region, rng, routeTarget, diff, difficulty, profile, progress };
  progress('Building mission…');
  const built = await BUILDERS[typeId](ctx);

  // legs
  const byId = Object.fromEntries(built.points.map((p) => [p.id, p]));
  const legs = [];
  for (let i = 0; i < built.route.length - 1; i++) {
    const a = byId[built.route[i]], b = byId[built.route[i + 1]];
    const nm = distNm(a, b);
    legs.push({ from: a.id, to: b.id, nm, brg: bearing(a, b), minutes: (nm / profile.cruiseKt) * 60 });
  }
  const routeNm = legs.reduce((s, l) => s + l.nm, 0) + (built.routeNmExtra || 0);
  const flyMin = (routeNm / profile.cruiseKt) * 60;
  const taskMin = built.tasks.reduce((s, t) => s + (t.minutes || 0), 0);
  let estMinutes = Math.round(flyMin + taskMin);
  if (built.routeNmExtra) estMinutes = Math.round(((legs.reduce((s, l) => s + l.nm, 0)) / profile.cruiseKt) * 60 + taskMin);
  const timeLimitMin = diff.timeFactor ? Math.ceil((estMinutes * diff.timeFactor) / 5) * 5 : null;

  // elevations: points + profile samples
  progress('Fetching terrain elevations…');
  const samples = [];
  const totalLegNm = legs.reduce((s, l) => s + l.nm, 0);
  const step = Math.max(0.3, totalLegNm / 90);
  let acc = 0;
  for (const l of legs) {
    const a = byId[l.from], b = byId[l.to];
    const n = Math.max(1, Math.round(l.nm / step));
    for (let i = 0; i < n; i++) samples.push({ ...interpolate(a, b, i / n), d: acc + (l.nm * i) / n });
    acc += l.nm;
  }
  const last = byId[built.route[built.route.length - 1]];
  samples.push({ lat: last.lat, lon: last.lon, d: acc });
  const elev = await elevations([...built.points, ...samples]);
  built.points.forEach((p, i) => { p.elevFt = elev[i] != null ? Math.round(mToFt(elev[i])) : null; });
  const profileData = samples.map((s, i) => ({ d: s.d, ft: elev[built.points.length + i] != null ? mToFt(elev[built.points.length + i]) : null }));
  const maxTerrainFt = Math.max(0, ...profileData.map((p) => p.ft || 0));

  // description hint
  const scenePt = built.points.find((p) => ['scene', 'fire', 'area', 'drop', 'dest'].includes(p.role));
  let nearPlace = null;
  if (scenePt) {
    progress('Naming the area…');
    // cosmetic only – never wait long for it
    nearPlace = await Promise.race([nearestPlaceName(scenePt), new Promise((r) => setTimeout(() => r(null), 8000))]);
  }

  // warnings
  const warnings = [...equipmentWarnings(profile, opts.equipReq)];
  if (timeOfDay === 'night' && !profile.equipment.searchlight) warnings.push('Night mission without a searchlight.');
  if (estMinutes + 20 > profile.enduranceMin) warnings.push(`Estimated ${estMinutes} min + 20 min reserve exceeds the ${profile.enduranceMin} min endurance – plan a refuel.`);
  const deviation = opts.lengthMode === 'time' ? (estMinutes - opts.lengthValue) / opts.lengthValue : (routeNm - opts.lengthValue) / opts.lengthValue;
  if (Math.abs(deviation) > 0.35) warnings.push(`The mission came out ${deviation > 0 ? 'longer' : 'shorter'} than requested (real-world places didn't fit better) – regenerate for another layout.`);
  if (!spawn) warnings.push('No helipad or parking area found for the base – Mission Hub will spawn you at the airport reference point, which can be on the runway. Taxi or air-taxi clear before starting the mission work, or regenerate to retry the lookup.');
  const hosp = built.points.find((p) => p.role === 'hospital');
  if (hosp && !hosp.helipad) warnings.push('The hospital has no charted helipad – check the scenery and pick a landing spot nearby.');

  const mission = {
    version: 1,
    id: `${Date.now().toString(36)}-${seed}`,
    seed, createdAt: new Date().toISOString(),
    type: typeId, typeLabel: MISSION_TYPES[typeId].label,
    difficulty, difficultyLabel: diff.label, lz: diff.lz, hint: diff.hint,
    profileId: profile.id, profileName: profile.name, category: profile.category, cruiseKt: profile.cruiseKt,
    regionName: region?.name || null,
    base: (({ spawn: _s, ...b }) => b)(base), spawn: spawn || null, weather, timeOfDay, startState: opts.startState,
    points: built.points, areas: built.areas, tasks: built.tasks, route: built.route, legs,
    routeNm: Math.round(routeNm * 10) / 10, estMinutes, timeLimitMin,
    fuelMin: estMinutes + 20, maxTerrainFt: Math.round(maxTerrainFt),
    profileData, nearPlace, story: built.story, warnings, flown: false,
    requested: { lengthMode: opts.lengthMode, lengthValue: opts.lengthValue, equipReq: opts.equipReq, lucky: !!opts.lucky },
  };
  if (scenePt) {
    mission.sceneHint = `${distNm(base, scenePt).toFixed(1)} NM ${compass(bearing(base, scenePt))} of ${base.name}${nearPlace ? `, near ${nearPlace}` : ''}`;
  }
  mission.briefing = writeBriefing(mission, rng);
  return mission;
}
