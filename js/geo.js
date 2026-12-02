// Geodesy helpers. Distances in NM unless stated.
const R_NM = 3440.065;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function distNm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(h));
}

export const nmToM = (nm) => nm * 1852;
export const mToNm = (m) => m / 1852;
export const mToFt = (m) => m * 3.28084;

export function bearing(a, b) {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function destination(p, brgDeg, dNm) {
  const d = dNm / R_NM;
  const brg = toRad(brgDeg);
  const lat1 = toRad(p.lat);
  const lon1 = toRad(p.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brg));
  const lon2 = lon1 + Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lon: ((toDeg(lon2) + 540) % 360) - 180 };
}

export function interpolate(a, b, f) {
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

export function compass(brg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(brg / 22.5) % 16];
}

export function fmtLatLon(p) {
  const f = (v, pos, neg) => {
    const h = v >= 0 ? pos : neg;
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = (a - d) * 60;
    return `${h}${d}°${m.toFixed(2).padStart(5, '0')}'`;
  };
  return `${f(p.lat, 'N', 'S')} ${f(p.lon, 'E', 'W')}`;
}

// Degrees-minutes-seconds format as used in MSFS .pln WorldPosition.
export function plnPos(p, altFt) {
  const f = (v, pos, neg) => {
    const h = v >= 0 ? pos : neg;
    const a = Math.abs(v);
    const d = Math.floor(a);
    const mf = (a - d) * 60;
    const m = Math.floor(mf);
    const s = (mf - m) * 60;
    return `${h}${d}° ${m}' ${s.toFixed(2)}"`;
  };
  const alt = (altFt >= 0 ? '+' : '-') + Math.abs(altFt).toFixed(2).padStart(9, '0');
  return `${f(p.lat, 'N', 'S')},${f(p.lon, 'E', 'W')},${alt}`;
}
