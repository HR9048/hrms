// Small SVG / CSS charts for the transfer dashboard (no chart library needed).

export const PALETTE = ['#0d6efd', '#198754', '#fd7e14', '#6f42c1', '#20c997', '#dc3545', '#0dcaf0', '#d63384', '#6c757d', '#ffc107'];

export const STATUS_COLOR = {
  PENDING: '#ffc107', RETURNED: '#0dcaf0', VERIFIED: '#6f42c1', APPROVED: '#0d6efd', ORDERED: '#6610f2',
  RELIEVED: '#20c997', COMPLETED: '#198754', REJECTED: '#dc3545', WITHDRAWN: '#6c757d',
};
export const STATUS_LABEL = {
  PENDING: 'In approval', RETURNED: 'Returned', VERIFIED: 'Verified (window)', APPROVED: 'Approved', ORDERED: 'Order issued',
  RELIEVED: 'Relieved', COMPLETED: 'Completed', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn',
};

/** Donut: data = [{ label, value, color }] */
export function Donut({ data, size = 170, centerLabel = 'total' }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  let off = 0;
  return (
    <svg width={size} height={size} viewBox="0 0 140 140" role="img" aria-label="Distribution">
      <circle cx="70" cy="70" r={R} fill="none" stroke="var(--bs-border-color, #dee2e6)" strokeWidth="22" />
      {total > 0 && data.filter((d) => d.value > 0).map((d) => {
        const len = (d.value / total) * C;
        const el = (
          <circle key={d.label} cx="70" cy="70" r={R} fill="none" stroke={d.color} strokeWidth="22"
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 70 70)">
            <title>{`${d.label}: ${d.value}`}</title>
          </circle>
        );
        off += len;
        return el;
      })}
      <text x="70" y="68" textAnchor="middle" fontSize="24" fontWeight="700" fill="currentColor">{total}</text>
      <text x="70" y="85" textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.6">{centerLabel}</text>
    </svg>
  );
}

export function Legend({ data }) {
  return (
    <ul className="list-unstyled small mb-0">
      {data.map((d) => (
        <li key={d.label} className="d-flex align-items-center gap-2 mb-1">
          <span style={{ width: 10, height: 10, borderRadius: 2, background: d.color, display: 'inline-block' }} />
          <span className="flex-grow-1">{d.label}</span>
          <b>{d.value}</b>
        </li>
      ))}
    </ul>
  );
}

/** Horizontal bars: rows = [{ name, count }], colors optional (per row) */
export function HBars({ rows, color = '#0d6efd', colors, empty = 'No data yet.' }) {
  const list = rows || [];
  if (list.length === 0 || list.every((r) => !r.count)) return <div className="text-muted small py-3 text-center">{empty}</div>;
  const max = Math.max(1, ...list.map((r) => r.count));
  return (
    <div>
      {list.map((r, i) => (
        <div key={`${r.name}-${i}`} className="mb-2">
          <div className="d-flex justify-content-between small">
            <span className="text-truncate me-2" title={r.name}>{r.name}</span>
            <b>{r.count}</b>
          </div>
          <div className="rounded" style={{ background: 'var(--bs-secondary-bg, #e9ecef)', height: 8 }}>
            <div className="rounded" style={{ width: `${(r.count / max) * 100}%`, height: 8, background: colors ? colors[i % colors.length] : color, transition: 'width .4s' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const niceMax = (m) => {
  const p = 10 ** Math.floor(Math.log10(Math.max(m, 1)));
  return Math.max(2, Math.ceil(m / (2 * p)) * 2 * p);
};

/** Grouped columns: labels = ['Jan', ...], series = [{ name, color, values: [] }] */
export function Columns({ labels, series, height = 190 }) {
  const W = 560, padL = 30, padR = 8, padT = 10, padB = 24, H = height;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const top = niceMax(max);
  const gw = (W - padL - padR) / labels.length;
  const bw = Math.min(14, (gw - 6) / series.length);
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Trend">
        {[0, top / 2, top].map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--bs-border-color, #dee2e6)" strokeDasharray={t === 0 ? '' : '3 3'} />
            <text x={padL - 4} y={y(t) + 3} textAnchor="end" fontSize="9" fill="currentColor" opacity="0.6">{t}</text>
          </g>
        ))}
        {labels.map((l, i) => (
          <g key={l + i}>
            {series.map((s, k) => {
              const v = s.values[i] || 0;
              const x = padL + i * gw + (gw - bw * series.length) / 2 + k * bw;
              return (
                <rect key={s.name} x={x} y={y(v)} width={bw - 1} height={Math.max(0, y(0) - y(v))} rx="2" fill={s.color}>
                  <title>{`${l} · ${s.name}: ${v}`}</title>
                </rect>
              );
            })}
            <text x={padL + i * gw + gw / 2} y={H - 8} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.7">{l}</text>
          </g>
        ))}
      </svg>
      <div className="d-flex gap-3 justify-content-center small">
        {series.map((s) => (
          <span key={s.name}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: s.color }} /> {s.name}</span>
        ))}
      </div>
    </div>
  );
}

/** One bar split in parts: parts = [{ value, color, label }] */
export function SplitBar({ parts, height = 10 }) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0) || 1;
  return (
    <div className="d-flex rounded overflow-hidden" style={{ height, background: 'var(--bs-secondary-bg, #e9ecef)' }}>
      {parts.filter((p) => p.value > 0).map((p) => (
        <div key={p.label} title={`${p.label}: ${p.value}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
      ))}
    </div>
  );
}