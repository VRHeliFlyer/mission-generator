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
  return { id: `${el.type}/${el.id}`, type: el.type, lat, lon, tags: el.tags || {}, name: el.tags?.name || null };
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
