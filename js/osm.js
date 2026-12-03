// OpenStreetMap (Overpass) and elevation (Open-Meteo) lookups.

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const cache = new Map();

async function overpass(body, timeoutS = 25, retry = true) {
  const q = `[out:json][timeout:${timeoutS}];${body}`;
  if (cache.has(q)) return cache.get(q);
  // Race all mirrors; the first valid answer wins, the others are aborted.
  const ctrls = ENDPOINTS.map(() => new AbortController());
  const timer = setTimeout(() => ctrls.forEach((c) => c.abort()), (timeoutS + 20) * 1000);
  try {
    const els = await Promise.any(ENDPOINTS.map(async (url, i) => {
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrls[i].signal,
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const json = await res.json();
      if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      return (json.elements || []).map(normalize).filter(Boolean);
    }));
    ctrls.forEach((c) => c.abort());
    cache.set(q, els);
    return els;
  } catch (e) {
    if (retry) {
      await new Promise((r) => setTimeout(r, 3000));
      return overpass(body, timeoutS, false);
    }
    const msg = e.errors ? e.errors.map((x) => x.message).join('; ') : e.message;
    throw new Error('OpenStreetMap lookup failed (' + msg + ')');
  } finally {
    clearTimeout(timer);
  }
}

function normalize(el) {
  // ways with geometry: take a vertex in the middle so the point lies exactly on the line
  const mid = el.geometry?.length ? el.geometry[Math.floor(el.geometry.length / 2)] : null;
  const lat = el.lat ?? el.center?.lat ?? mid?.lat;
  const lon = el.lon ?? el.center?.lon ?? mid?.lon;
  if (lat == null || lon == null) return null;
  return { id: `${el.type}/${el.id}`, type: el.type, lat, lon, tags: el.tags || {}, name: el.tags?.name || null, geom: el.geometry || null };
}

const around = (r, p) => `(around:${Math.round(r)},${p.lat.toFixed(5)},${p.lon.toFixed(5)})`;

// Query templates per feature kind. Each returns the Overpass body.
const KINDS = {
  road: (a) => `way["highway"~"^(primary|secondary|tertiary)$"]${a};out geom qt 30;`,
  water: (a) => `(nwr["natural"="water"]["water"~"^(lake|reservoir)$"]${a};nwr["natural"="bay"]${a};);out center tags 60;`,
  bigWater: (a) => `(nwr["natural"="water"]["water"~"^(lake|reservoir)$"]["name"]${a};nwr["natural"="bay"]["name"]${a};);out center tags 40;`,
  piste: (a) => `way["piste:type"="downhill"]${a};out geom qt 30;`,
  peak: (a) => `node["natural"~"^(peak|saddle)$"]${a};out 100;`,
  path: (a) => `way["highway"="path"]${a};out geom qt 30;`,
  cliff: (a) => `way["natural"~"^(cliff|ridge|arete)$"]${a};out geom qt 30;`,
  forest: (a) => `(way["landuse"="forest"]${a};way["natural"="wood"]${a};);out center tags 80;`,
  medical: (a) => `(nwr["amenity"="hospital"]${a};nwr["aeroway"="helipad"]${a};);out center tags 250;`,
  recon: (a) => `(nwr["landuse"="quarry"]${a};nwr["waterway"="dam"]${a};nwr["power"="plant"]${a};nwr["man_made"~"^(tower|mast|water_tower|communications_tower)$"]${a};nwr["historic"~"^(castle|ruins)$"]${a};nwr["landuse"="landfill"]${a};nwr["aeroway"="aerodrome"]${a};);out center tags 120;`,
  slingDrop: (a) => `(nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]${a};nwr["amenity"="shelter"]${a};nwr["man_made"~"^(mast|communications_tower)$"]${a};nwr["landuse"="construction"]${a};);out center tags 80;`,
  airport: (a) => `nwr["aeroway"="aerodrome"]["icao"]${a};out center tags 60;`,
  heliBase: (a) => `nwr["aeroway"~"^(heliport|helipad|aerodrome)$"]${a};out center tags 60;`,
  place: (a) => `node["place"~"^(city|town|village|hamlet|locality)$"]${a};out 40;`,
};

export async function findFeatures(kind, center, radiusM) {
  const body = KINDS[kind](around(radiusM, center));
  return overpass(body);
}

export async function resolveIcao(icao) {
  const code = icao.trim().toUpperCase();
  const els = await overpass(`nwr["icao"="${code.replace(/[^A-Z0-9]/g, '')}"];out center tags 5;`, 30);
  const best = els.find((e) => /aerodrome|heliport/.test(e.tags.aeroway || '')) || els[0];
  if (!best) return null;
  return { icao: code, name: best.name || code, lat: best.lat, lon: best.lon };
}

export async function nearestBase(p) {
  const els = await findFeatures('heliBase', p, 15000);
  if (!els.length) return null;
  const d = (e) => (e.lat - p.lat) ** 2 + ((e.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) ** 2;
  els.sort((x, y) => d(x) - d(y));
  const e = els[0];
  return { icao: e.tags.icao || null, name: e.name || (e.tags.aeroway === 'helipad' ? 'Helipad' : 'Airfield'), lat: e.lat, lon: e.lon };
}

// ---------- spawn spot at the base ----------
// Mission Hub moves the aircraft to the Spawn object, so it must sit on a parking
// area – not on the aerodrome reference point (often the middle of the runway).

const GA_RE = /general aviation|allgemeine luftfahrt|\bGA\b|\bGAT\b|\bAL\b|kleinflug|light aircraft|small aircraft|heli|aeroclub|flying club|fliegerclub|sportflug/i;
const AIRLINE_RE = /terminal|cargo|fracht|military|militär|maintenance|wartung|deicing|enteisung/i;

function hint(tags) {
  return [tags.name, tags.ref, tags.description, tags.note, tags.operator, tags['aeroway:apron']].filter(Boolean).join(' ');
}

// metres east/north of origin (good enough over an airfield)
function toXY(o, p) {
  const k = 111320;
  return [(p.lon - o.lon) * k * Math.cos((o.lat * Math.PI) / 180), (p.lat - o.lat) * k];
}
function fromXY(o, [x, y]) {
  const k = 111320;
  return { lat: o.lat + y / k, lon: o.lon + x / (k * Math.cos((o.lat * Math.PI) / 180)) };
}

// polygon centroid + area (m²); centroid pulled inside when the shape is concave
function polySpot(geom) {
  const o = geom[0];
  const pts = geom.map((g) => toXY(o, g));
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1) return null;
  let c = [cx / (3 * a), cy / (3 * a)];
  const inside = ([x, y]) => {
    let r = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
    }
    return r;
  };
  if (!inside(c)) {
    // walk from the closest vertex towards the centroid until we are inside
    const v = pts.reduce((b, p) => (Math.hypot(p[0] - c[0], p[1] - c[1]) < Math.hypot(b[0] - c[0], b[1] - c[1]) ? p : b));
    let found = null;
    for (let t = 0.05; t <= 1; t += 0.05) {
      const q = [v[0] + (c[0] - v[0]) * t, v[1] + (c[1] - v[1]) * t];
      if (inside(q)) { found = [v[0] + (c[0] - v[0]) * Math.min(1, t + 0.1), v[1] + (c[1] - v[1]) * Math.min(1, t + 0.1)]; break; }
    }
    if (!found || !inside(found)) return null;
    c = found;
  }
  return { ...fromXY(o, c), areaM2: Math.abs(a) / 2 };
}

const SPAWN_SET = 'nwr["aeroway"~"^(helipad|apron|parking_position)$"]';

export async function findSpawnSpot(base, category = 'heli') {
  const ll = `${base.lat.toFixed(5)},${base.lon.toFixed(5)}`;
  // 1) everything inside the aerodrome/heliport polygon that contains the base point
  let els = await overpass(`is_in(${ll})->.x;area.x["aeroway"~"^(aerodrome|heliport)$"]->.ar;(${SPAWN_SET}(area.ar););out geom tags 300;`, 25);
  // 2) base point outside the polygon (or unmapped polygon): look close around it
  if (!els.length) els = await overpass(`(${SPAWN_SET}${around(1500, base)};);out geom tags 300;`, 25);
  const heli = category === 'heli';
  const cands = [];
  for (const e of els) {
    const t = e.tags, h = hint(t), ga = GA_RE.test(h), bad = AIRLINE_RE.test(h);
    if (t.aeroway === 'helipad') {
      if (!heli) continue;
      const spot = e.geom?.length > 3 ? polySpot(e.geom) : { lat: e.lat, lon: e.lon };
      if (spot) cands.push({ ...spot, kind: 'helipad', label: e.name ? `helipad "${e.name}"` : 'helipad', score: 100 - (bad ? 30 : 0) });
    } else if (t.aeroway === 'parking_position') {
      if (e.type !== 'node' && !e.geom?.length) continue;
      const spot = e.type === 'node' ? { lat: e.lat, lon: e.lon } : (e.geom.length > 3 ? polySpot(e.geom) : e.geom[0]);
      if (spot) cands.push({ lat: spot.lat, lon: spot.lon, kind: 'parking', label: `parking position${e.name || t.ref ? ' ' + (e.name || t.ref) : ''}`, score: (ga ? 85 : 35) - (bad ? 30 : 0) });
    } else if (t.aeroway === 'apron' && e.geom?.length > 3) {
      const spot = polySpot(e.geom);
      if (!spot || spot.areaM2 < 1500) continue; // tiny wash pads etc.
      // unnamed aprons: prefer smaller ones (GA aprons are smaller than airline aprons)
      const sizeScore = 45 - Math.min(25, Math.log10(spot.areaM2) * 5);
      cands.push({ lat: spot.lat, lon: spot.lon, kind: 'apron', label: e.name ? `apron "${e.name}"` : (ga ? 'GA apron' : 'apron'), score: (ga ? 80 : sizeScore) - (bad ? 30 : 0) });
    }
  }
  if (!cands.length) return null;
  // far-away spots (other airfield, hospital helipad in town) are useless
  const near = cands.filter((c) => Math.hypot(...toXY(base, c)) < 3500);
  if (!near.length) return null;
  near.sort((a, b) => b.score - a.score || Math.hypot(...toXY(base, a)) - Math.hypot(...toXY(base, b)));
  const { score, areaM2, ...best } = near[0];
  return best;
}

export async function nearestPlaceName(p) {
  try {
    const els = await findFeatures('place', p, 8000);
    if (!els.length) return null;
    const d = (e) => (e.lat - p.lat) ** 2 + ((e.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) ** 2;
    els.sort((x, y) => d(x) - d(y));
    return els.find((e) => e.name)?.name || null;
  } catch {
    return null;
  }
}

// Elevations in metres for a list of points (batched by 100).
export async function elevations(points) {
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const chunk = points.slice(i, i + 100);
    const lat = chunk.map((p) => p.lat.toFixed(5)).join(',');
    const lon = chunk.map((p) => p.lon.toFixed(5)).join(',');
    try {
      const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`);
      const json = await res.json();
      out.push(...(json.elevation || chunk.map(() => null)));
    } catch {
      out.push(...chunk.map(() => null));
    }
  }
  return out;
}
