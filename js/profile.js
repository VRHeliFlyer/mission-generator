// Elevation profile as inline SVG.

export function profileSvg(m, { width = 900, height = 220, light = false } = {}) {
  const data = m.profileData.filter((p) => p.ft != null);
  if (data.length < 2) return '<p class="muted">No elevation data available.</p>';
  const pad = { l: 52, r: 12, t: 14, b: 28 };
  const maxD = data[data.length - 1].d || 1;
  const maxFt = Math.max(...data.map((p) => p.ft)) * 1.15 + 200;
  const minFt = Math.max(0, Math.min(...data.map((p) => p.ft)) - 300);
  const x = (d) => pad.l + (d / maxD) * (width - pad.l - pad.r);
  const y = (ft) => pad.t + (1 - (ft - minFt) / (maxFt - minFt)) * (height - pad.t - pad.b);
  const fg = light ? '#333' : '#8b98a5';
  const grid = light ? '#ddd' : '#2a3540';
  let path = `M ${x(0)} ${y(minFt)} ` + data.map((p) => `L ${x(p.d).toFixed(1)} ${y(p.ft).toFixed(1)}`).join(' ') + ` L ${x(maxD)} ${y(minFt)} Z`;
  const ticks = [];
  const stepFt = niceStep((maxFt - minFt) / 4);
  for (let v = Math.ceil(minFt / stepFt) * stepFt; v <= maxFt; v += stepFt) {
    ticks.push(`<line x1="${pad.l}" x2="${width - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="${grid}"/>` +
      `<text x="${pad.l - 6}" y="${y(v) + 4}" fill="${fg}" font-size="11" text-anchor="end">${v.toLocaleString('en')}</text>`);
  }
  const stepNm = niceStep(maxD / 6);
  for (let v = 0; v <= maxD; v += stepNm) {
    ticks.push(`<text x="${x(v)}" y="${height - 8}" fill="${fg}" font-size="11" text-anchor="middle">${v.toFixed(stepNm < 1 ? 1 : 0)}</text>`);
  }
  // waypoint markers
  let acc = 0;
  const byId = Object.fromEntries(m.points.map((p) => [p.id, p]));
  const marks = [];
  m.route.forEach((id, i) => {
    if (i > 0) acc += m.legs[i - 1].nm;
    marks.push(`<line x1="${x(acc)}" x2="${x(acc)}" y1="${pad.t}" y2="${height - pad.b}" stroke="#fbbf24" stroke-dasharray="3 3"/>` +
      `<text x="${x(acc) + 3}" y="${pad.t + 10}" fill="#fbbf24" font-size="11">${byId[id].name.slice(0, 18)}</text>`);
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:${width}px">
    ${ticks.join('')}
    <path d="${path}" fill="${light ? '#c8b89a' : '#4b5563'}" stroke="${light ? '#7c6a4c' : '#9ca3af'}" stroke-width="1"/>
    ${marks.join('')}
    <text x="${pad.l}" y="${height - 8}" fill="${fg}" font-size="10" text-anchor="end" dx="-6">ft / NM</text>
  </svg>`;
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p;
}
