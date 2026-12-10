import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDashboardNodes, getTransferDashboard } from '../../api/transfers';
import useTransferAccess from '../../hooks/useTransferAccess';
import { errMsg, fmtDate, fmtDateTime, StatusBadge } from './TransferBits';
import { Columns, Donut, HBars, Legend, SplitBar, PALETTE, STATUS_COLOR, STATUS_LABEL } from './TransferCharts';
import DashboardNodeFilter, { chainNames, defaultChain } from './DashboardNodeFilter';

/* ------------------------------------------------------------------ small building blocks */

function Card({ title, icon, right, children, className = '' }) {
  return (
    <div className={`card shadow-sm h-100 ${className}`}>
      {title && (
        <div className="card-header d-flex align-items-center gap-2 py-2">
          {icon && <i className={`bi ${icon} text-primary`} />}
          <span className="fw-semibold">{title}</span>
          {right && <span className="ms-auto small">{right}</span>}
        </div>
      )}
      <div className="card-body">{children}</div>
    </div>
  );
}

function Kpi({ icon, tone = 'primary', label, value, sub, to }) {
  const body = (
    <div className="card shadow-sm h-100">
      <div className="card-body d-flex align-items-center gap-3 py-3">
        <div className={`rounded-3 d-flex align-items-center justify-content-center bg-${tone}-subtle text-${tone}`} style={{ width: 46, height: 46, fontSize: 22 }}>
          <i className={`bi ${icon}`} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="text-muted small text-truncate">{label}</div>
          <div className="fs-4 fw-bold lh-1">{value}</div>
          {sub && <div className="text-muted text-truncate" style={{ fontSize: 11 }}>{sub}</div>}
        </div>
      </div>
    </div>
  );
  return to ? <Link to={to} className="text-decoration-none text-reset d-block h-100">{body}</Link> : body;
}

const monthShort = (m) => new Date(`${m}-01T00:00:00`).toLocaleString('en-GB', { month: 'short' });

const STAGE = { PENDING: 1, RETURNED: 1, VERIFIED: 1, APPROVED: 2, ORDERED: 3, RELIEVED: 4, COMPLETED: 6 };
const STAGES = ['Applied', 'Approval', 'Order', 'Relieved', 'Joined', 'Posted'];

function MiniProgress({ status }) {
  const at = STAGE[status] ?? 0;
  const stopped = status === 'REJECTED' || status === 'WITHDRAWN';
  return (
    <div className="d-flex gap-1" title={stopped ? STATUS_LABEL[status] : STAGES[Math.min(at, 5)]}>
      {STAGES.map((s, i) => (
        <div key={s} style={{ height: 5, flex: 1, borderRadius: 3, background: stopped ? '#dc354566' : i < at ? '#198754' : i === at ? '#0d6efd' : 'var(--bs-secondary-bg, #e9ecef)' }} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ employee */

const WINDOW_STATE = {
  OPEN: ['success', 'Open now'], UPCOMING: ['info', 'Opens soon'], CLOSED: ['secondary', 'Applications closed'],
  RANKED: ['primary', 'Ranking done'], LIST_PUBLISHED: ['primary', 'List published'],
};
const MODE_TEXT = { INDIVIDUAL: 'Single request', MUTUAL: 'Mutual exchange', WINDOW: 'Through a transfer window' };
const RELATION = { MINE: 'Raised by you', ON_MY_NAME: 'Raised on your name', PARTNER: 'You are the exchange partner' };

function EmployeeBoard({ data }) {
  const [tab, setTab] = useState('ALL');
  const reqs = data.requests || [];
  const shown = tab === 'ALL' ? reqs : reqs.filter((r) => r.relation === tab);
  const count = (k) => reqs.filter((r) => r.relation === k).length;
  const consent = reqs.filter((r) => r.needsMyConsent);

  return (
    <div className="container-fluid py-3">
      <div className="card shadow-sm mb-3">
        <div className="card-body d-flex flex-wrap align-items-center gap-3">
          <div className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center" style={{ width: 52, height: 52, fontSize: 22 }}>
            {(data.me.name || '?').trim().charAt(0).toUpperCase()}
          </div>
          <div className="me-auto">
            <h5 className="mb-0">{data.me.name}</h5>
            <div className="text-muted small">
              {[data.me.code, data.me.designation, data.me.department].filter(Boolean).join(' · ')}
              {data.me.place && <div><i className="bi bi-geo-alt me-1" />{data.me.place}</div>}
            </div>
          </div>
          {data.hasPolicy && !data.hasOpenRequest && <Link to="/transfers/new" className="btn btn-primary"><i className="bi bi-plus-lg me-1" />Apply for a transfer</Link>}
          {data.hasOpenRequest && <span className="badge text-bg-warning">You already have a transfer in progress</span>}
        </div>
      </div>

      {consent.map((r) => (
        <div key={r.id} className="alert alert-warning d-flex align-items-center gap-2 py-2">
          <i className="bi bi-hand-thumbs-up" />
          <div className="me-auto">Your consent is needed for <b>{r.requestNo}</b> ({r.typeName}).</div>
          <Link to={`/transfers/${r.id}`} className="btn btn-sm btn-warning">Open and respond</Link>
        </div>
      ))}

      <div className="row g-3 mb-3">
        <div className="col-lg-7">
          <Card title="My transfer applications" icon="bi-arrow-left-right"
            right={<Link to="/transfers/list" className="text-decoration-none">See all</Link>}>
            <ul className="nav nav-pills mb-3 small">
              {[['ALL', `All (${reqs.length})`], ['MINE', `Raised by me (${count('MINE')})`], ['ON_MY_NAME', `On my name (${count('ON_MY_NAME')})`], ['PARTNER', `Exchange (${count('PARTNER')})`]].map(([k, l]) => (
                <li className="nav-item" key={k}><button className={`nav-link py-1 ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button></li>
              ))}
            </ul>
            {shown.length === 0 && <div className="text-muted text-center py-4">No applications here yet.</div>}
            <div className="list-group list-group-flush">
              {shown.map((r) => (
                <Link key={r.id} to={`/transfers/${r.id}`} className="list-group-item list-group-item-action px-0">
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div>
                      <div className="fw-semibold">{r.requestNo} <span className="text-muted fw-normal">· {r.typeName}</span></div>
                      <div className="small text-muted">{r.fromName} <i className="bi bi-arrow-right mx-1" /> {r.toName || '—'}</div>
                      <div className="small text-muted">
                        {RELATION[r.relation]}{r.relation === 'ON_MY_NAME' && r.raisedByName ? ` by ${r.raisedByName}` : ''} · {fmtDateTime(r.requestedDate || r.createdAt)}
                      </div>
                      {r.status === 'PENDING' && r.stepName && <div className="small text-primary">Waiting at: {r.stepName}</div>}
                      {r.selStatus && <div className="small">Window result: <b>{r.selStatus === 'SELECTED' ? 'Selected' : 'Waiting list'}</b>{r.rankNo != null ? ` · rank #${r.rankNo}` : ''}</div>}
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  <div className="mt-2"><MiniProgress status={r.status} /></div>
                </Link>
              ))}
            </div>
          </Card>
        </div>

        <div className="col-lg-5">
          <Card title="Transfer windows" icon="bi-calendar-event">
            {(data.windows || []).length === 0 && <div className="text-muted text-center py-4">No transfer window is published at the moment.</div>}
            {(data.windows || []).map((w) => {
              const [tone, label] = WINDOW_STATE[w.state] || ['secondary', w.state];
              return (
                <div key={w.id} className="border rounded p-3 mb-2">
                  <div className="d-flex justify-content-between align-items-start">
                    <div><div className="fw-semibold">{w.name}</div><div className="small text-muted">{w.typeName}</div></div>
                    <span className={`badge text-bg-${tone}`}>{label}</span>
                  </div>
                  <dl className="row small mb-0 mt-2">
                    <dt className="col-5 text-muted fw-normal">Apply between</dt><dd className="col-7 mb-1">{fmtDateTime(w.applyFrom)} – {fmtDateTime(w.applyTo)}</dd>
                    {w.objectionFrom && (<><dt className="col-5 text-muted fw-normal">Objections</dt><dd className="col-7 mb-1">{fmtDateTime(w.objectionFrom)} – {fmtDateTime(w.objectionTo)}</dd></>)}
                    {w.ordersFrom && (<><dt className="col-5 text-muted fw-normal">Orders from</dt><dd className="col-7 mb-1">{fmtDateTime(w.ordersFrom)}</dd></>)}
                    {w.effectiveOn && (<><dt className="col-5 text-muted fw-normal">Effective on</dt><dd className="col-7 mb-1">{fmtDate(w.effectiveOn)}</dd></>)}
                    {w.totalSeats != null && (<><dt className="col-5 text-muted fw-normal">Seats</dt><dd className="col-7 mb-1">{w.totalSeats}</dd></>)}
                    {w.area && (<><dt className="col-5 text-muted fw-normal">Area</dt><dd className="col-7 mb-1">{w.area}</dd></>)}
                  </dl>
                  {!w.appliesToMe && <div className="small text-muted mt-1"><i className="bi bi-info-circle me-1" />This window is not for your place.</div>}
                  {w.myRequestId && <Link to={`/transfers/${w.myRequestId}`} className="btn btn-sm btn-outline-primary mt-2">Your application{w.mySelection ? ` · ${w.mySelection === 'SELECTED' ? 'Selected' : 'Waiting list'}` : ''}</Link>}
                  {w.state === 'OPEN' && w.appliesToMe && !w.myRequestId && !data.hasOpenRequest && <Link to="/transfers/new" className="btn btn-sm btn-success mt-2">Apply in this window</Link>}
                </div>
              );
            })}
          </Card>
        </div>
      </div>

      {(data.posts || []).map((p) => (
        <div className="mb-3" key={p.windowId}>
          <Card title={`Posts open in "${p.windowName}" for your designation`} icon="bi-geo-alt">
            {p.items.length === 0 ? <div className="text-muted text-center py-3">No free post is published for your designation right now.</div> : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead className="table-light"><tr><th>Location</th><th style={{ width: 90 }} className="text-end">Vacant</th><th style={{ width: 240 }}>Sanctioned · working · coming</th></tr></thead>
                  <tbody>
                    {p.items.map((x) => (
                      <tr key={x.nodeId}>
                        <td>{x.place}</td>
                        <td className="text-end"><span className="badge text-bg-success">{x.vacancy}</span></td>
                        <td>
                          <SplitBar parts={[{ value: x.working, color: '#0d6efd', label: 'Working' }, { value: x.incoming, color: '#ffc107', label: 'Coming' }, { value: x.vacancy, color: '#198754', label: 'Vacant' }]} />
                          <div className="text-muted" style={{ fontSize: 11 }}>{x.sanctioned} sanctioned · {x.working} working · {x.incoming} coming</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="small text-muted mt-2">{data.note}</div>
          </Card>
        </div>
      ))}

      <h6 className="mt-4 mb-2">Transfers you can apply for</h6>
      <div className="row g-3">
        {(data.types || []).length === 0 && <div className="col-12 text-muted">No transfer type is open for employees at the moment.</div>}
        {(data.types || []).map((t) => (
          <div className="col-md-6 col-xl-4" key={t.typeKey}>
            <Card>
              <div className="d-flex justify-content-between align-items-start mb-1">
                <div className="fw-semibold">{t.name}</div>
                {t.eligible === true && <span className="badge text-bg-success">You can apply</span>}
                {t.eligible === false && <span className="badge text-bg-danger">Not eligible yet</span>}
                {t.eligible == null && <span className="badge text-bg-secondary">Checked on apply</span>}
              </div>
              <div className="small text-muted mb-2">{MODE_TEXT[t.procMode] || t.procMode}</div>
              <div className="d-flex flex-wrap gap-1 mb-2">
                {t.needsConsent && <span className="badge text-bg-light border">Consent needed</span>}
                {t.needsCategory && <span className="badge text-bg-light border">Reason category</span>}
                {t.hasForm && <span className="badge text-bg-light border">Extra form</span>}
                {t.deptChange !== 'NONE' && <span className="badge text-bg-light border">Department change {t.deptChange === 'REQUIRED' ? 'required' : 'optional'}</span>}
                {t.desigChange !== 'NONE' && <span className="badge text-bg-light border">Designation change {t.desigChange === 'REQUIRED' ? 'required' : 'optional'}</span>}
                {t.vacancyCheck !== 'NONE' && <span className="badge text-bg-light border">Vacancy checked</span>}
              </div>
              {(t.reasons || []).map((m, i) => <div key={i} className="small text-danger"><i className="bi bi-x-circle me-1" />{m}</div>)}
              {(t.notes || []).map((m, i) => <div key={i} className="small text-warning-emphasis"><i className="bi bi-exclamation-triangle me-1" />{m}</div>)}
              {(t.route || []).length > 0 && (
                <div className="mt-2">
                  <div className="small text-muted mb-1">Approval route</div>
                  <ol className="small ps-3 mb-0">{t.route.map((s, i) => <li key={i}>{s}</li>)}</ol>
                </div>
              )}
            </Card>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ officers */

function ManagementBoard() {
  const [lookups, setLookups] = useState(null);
  const [chain, setChain] = useState(null); // null until the user's own (end) node is known
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    getDashboardNodes().then((lk) => { setLookups(lk); setChain(defaultChain(lk)); }).catch((e) => { setErr(errMsg(e)); setLoading(false); });
  }, []);

  const nodeId = chain && chain.length ? chain[chain.length - 1] : null;
  const load = () => {
    if (chain === null) return;
    setLoading(true);
    getTransferDashboard(nodeId).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, [chain]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => (lookups && chain ? chainNames(lookups, chain) : []), [lookups, chain]);

  if (err && !data) return <div className="alert alert-danger m-3">{err}</div>;
  if (!data) return <div className="p-5 text-center"><div className="spinner-border" /></div>;

  const k = data.kpis;
  const statusData = (data.status || []).map((s) => ({ label: STATUS_LABEL[s.status] || s.status, value: s.count, color: STATUS_COLOR[s.status] || '#adb5bd' }));
  const months = (data.monthly || []);
  const agingColors = ['#198754', '#8bc34a', '#fd7e14', '#dc3545'];

  return (
    <div className="container-fluid py-3" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .2s' }}>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
        <h5 className="mb-0"><i className="bi bi-speedometer2 me-2" />Transfer dashboard</h5>
        <div className="ms-auto d-flex align-items-center gap-2 flex-wrap">
          {names.length === 0 ? <span className="badge text-bg-light border">All places in your data flow</span>
            : names.map((n, i) => <span key={n + i} className="badge text-bg-primary">{n}</span>)}
          {lookups && <button className="btn btn-outline-primary btn-sm" onClick={() => setFilterOpen(true)}><i className="bi bi-funnel me-1" />Filter by place</button>}
          <button className="btn btn-outline-secondary btn-sm" onClick={load} title="Refresh"><i className="bi bi-arrow-clockwise" /></button>
        </div>
      </div>
      {!data.hasPolicy && <div className="alert alert-warning py-2 small">No transfer policy is active, so only existing applications are counted.</div>}

      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-files" label="Applications" value={k.total} sub={`${k.thisYear} this year`} to="/transfers/list?view=all" /></div>
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-hourglass-split" tone="warning" label="In approval" value={k.inApproval} sub={`${k.returned} returned · ${k.awaitingWindow} in a window`} /></div>
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-person-check" tone={k.waitingForYou ? 'danger' : 'secondary'} label="Waiting for you" value={k.waitingForYou} sub="Open your inbox" to="/transfers/list?view=inbox" /></div>
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-check-circle" tone="success" label="Completed" value={k.completed} sub={`${k.approved} approved, being finalized`} /></div>
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-x-circle" tone="danger" label="Rejected" value={k.rejected} sub={`${k.withdrawn} withdrawn`} /></div>
        <div className="col-6 col-lg-4 col-xl-2"><Kpi icon="bi-stopwatch" tone="info" label="Average approval time" value={k.avgApprovalDays == null ? '–' : `${k.avgApprovalDays} d`} sub="from apply to final approval" /></div>
      </div>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><Kpi icon="bi-alarm" tone={k.overdue ? 'danger' : 'secondary'} label="Waiting over 5 days" value={k.overdue} sub="needs attention" /></div>
        <div className="col-6 col-lg-3"><Kpi icon="bi-file-earmark-check" tone="primary" label="Documents to verify" value={k.docsToReview} sub={`${k.docsRejected} rejected`} /></div>
        <div className="col-6 col-lg-3"><Kpi icon="bi-chat-left-text" tone={k.openObjections ? 'warning' : 'secondary'} label="Open objections" value={k.openObjections} /></div>
        <div className="col-6 col-lg-3"><Kpi icon="bi-arrow-repeat" tone="secondary" label="Due for rotation" value={k.dueForRotation ?? '–'} sub="stayed longer than the rule" to="/transfers/rotation" /></div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-lg-4">
          <Card title="Applications by status" icon="bi-pie-chart">
            <div className="d-flex align-items-center gap-3 flex-wrap justify-content-center">
              <Donut data={statusData} centerLabel="applications" />
              <div style={{ minWidth: 170 }}><Legend data={statusData} /></div>
            </div>
          </Card>
        </div>
        <div className="col-lg-5">
          <Card title="Last 12 months" icon="bi-graph-up">
            <Columns labels={months.map((m) => monthShort(m.month))} series={[
              { name: 'Raised', color: '#0d6efd', values: months.map((m) => m.raised) },
              { name: 'Completed', color: '#198754', values: months.map((m) => m.completed) },
              { name: 'Rejected', color: '#dc3545', values: months.map((m) => m.rejected) },
            ]} />
          </Card>
        </div>
        <div className="col-lg-3">
          <Card title="By transfer type" icon="bi-diagram-3"><HBars rows={data.byType} colors={PALETTE} /></Card>
        </div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-lg-4"><Card title="Where the pending applications are" icon="bi-signpost-split"><HBars rows={data.byStep} color="#ffc107" empty="Nothing is waiting." /></Card></div>
        <div className="col-lg-4"><Card title="How long pending applications have waited" icon="bi-clock-history"><HBars rows={data.aging} colors={agingColors} empty="Nothing is waiting." /></Card></div>
        <div className="col-lg-4"><Card title="By designation" icon="bi-person-badge"><HBars rows={data.byDesignation} colors={PALETTE} /></Card></div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-lg-5">
          <Card title="Movement between the branches" icon="bi-shuffle"
            right={<span><span className="badge" style={{ background: '#fd7e14' }}>&nbsp;</span> leaving &nbsp;<span className="badge" style={{ background: '#198754' }}>&nbsp;</span> arriving</span>}>
            {(data.branches || []).length === 0 && <div className="text-muted small text-center py-3">No branches below this place.</div>}
            {(data.branches || []).map((b) => {
              const max = Math.max(1, ...(data.branches || []).flatMap((x) => [x.outgoing, x.incoming]));
              return (
                <div key={b.name} className="mb-2">
                  <div className="small fw-semibold text-truncate" title={b.name}>{b.name}</div>
                  {[['outgoing', '#fd7e14'], ['incoming', '#198754']].map(([key, col]) => (
                    <div key={key} className="d-flex align-items-center gap-2" style={{ height: 14 }}>
                      <div className="rounded" style={{ width: `${(b[key] / max) * 100}%`, minWidth: b[key] ? 3 : 0, height: 8, background: col }} />
                      <span className="small">{b[key]}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </Card>
        </div>
        <div className="col-lg-3"><Card title="Most requested destinations" icon="bi-box-arrow-in-down"><HBars rows={data.topTo} color="#198754" /></Card></div>
        <div className="col-lg-4"><Card title="Most employees leaving from" icon="bi-box-arrow-up"><HBars rows={data.topFrom} color="#fd7e14" /></Card></div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-lg-6">
          <Card title="Posts: sanctioned, working, coming, vacant" icon="bi-people"
            right={<span className="text-muted">
              <span style={{ color: '#0d6efd' }}>■</span> working <span style={{ color: '#ffc107' }}>■</span> coming <span style={{ color: '#198754' }}>■</span> vacant
            </span>}>
            {(data.vacancy || []).length === 0 && <div className="text-muted small text-center py-3">No sanctioned strength is set for these places.</div>}
            {(data.vacancy || []).map((v) => (
              <div key={v.designation} className="mb-2">
                <div className="d-flex justify-content-between small"><span>{v.designation}</span><span className="text-muted">{v.sanctioned} sanctioned · {v.working} working · {v.incoming} coming · <b className={v.vacancy < 0 ? 'text-danger' : ''}>{v.vacancy} vacant</b></span></div>
                <SplitBar parts={[{ value: v.working, color: '#0d6efd', label: 'Working' }, { value: v.incoming, color: '#ffc107', label: 'Coming' }, { value: Math.max(0, v.vacancy), color: '#198754', label: 'Vacant' }]} />
              </div>
            ))}
          </Card>
        </div>
        <div className="col-lg-6">
          <Card title="Transfer windows" icon="bi-calendar-event">
            {(data.windows || []).length === 0 ? <div className="text-muted small text-center py-3">No window is running.</div> : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead className="table-light"><tr><th>Window</th><th>Status</th><th className="text-end">Applied</th><th className="text-end">Selected</th><th className="text-end">Waiting</th></tr></thead>
                  <tbody>
                    {data.windows.map((w) => (
                      <tr key={w.id}>
                        <td>{w.name}<div className="text-muted" style={{ fontSize: 11 }}>{fmtDate(w.applyFrom)} – {fmtDate(w.applyTo)}</div></td>
                        <td><StatusBadge status={w.status} /></td>
                        <td className="text-end">{w.requests}</td><td className="text-end">{w.selected}</td><td className="text-end">{w.waitlisted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-lg-7">
          <Card title="Waiting for you" icon="bi-inbox" right={<Link to="/transfers/list?view=inbox" className="text-decoration-none">Open inbox</Link>}>
            {(data.awaiting || []).length === 0 ? <div className="text-muted small text-center py-3">Nothing is waiting for you in these places.</div> : (
              <div className="list-group list-group-flush">
                {data.awaiting.map((a) => (
                  <Link key={a.id} to={`/transfers/${a.id}`} className="list-group-item list-group-item-action px-0">
                    <div className="d-flex justify-content-between gap-2">
                      <div>
                        <div className="fw-semibold">{a.requestNo} <span className="text-muted fw-normal">· {a.employeeName}</span></div>
                        <div className="small text-muted">{a.typeName} · {a.fromName} <i className="bi bi-arrow-right" /> {a.toName || '—'}</div>
                      </div>
                      <div className="text-end small"><div className="text-primary">{a.myAction}</div><div className="text-muted">{fmtDate(a.createdAt)}</div></div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>
        <div className="col-lg-5">
          <Card title="Recent activity" icon="bi-activity">
            {(data.recent || []).length === 0 ? <div className="text-muted small text-center py-3">No activity yet.</div> : (
              <ul className="list-unstyled small mb-0">
                {data.recent.map((r, i) => (
                  <li key={i} className="mb-2">
                    <Link to={`/transfers/${r.requestId}`} className="fw-semibold text-decoration-none">{r.requestNo}</Link>{' '}
                    <span className="badge text-bg-light border">{r.action}</span>
                    <div className="text-muted">{r.byName} · {fmtDateTime(r.at)}</div>
                    {r.remarks && <div className="text-truncate" title={r.remarks}>{r.remarks}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {filterOpen && (
        <DashboardNodeFilter lookups={lookups} chain={chain} onClose={() => setFilterOpen(false)} onApply={(c) => { setChain(c); setFilterOpen(false); }} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ entry */

export default function TransferDashboard() {
  const access = useTransferAccess();
  const [employee, setEmployee] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!access?.isEmployee) return;
    getTransferDashboard(null).then(setEmployee).catch((e) => setErr(errMsg(e)));
  }, [access?.isEmployee]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!access) return <div className="p-5 text-center"><div className="spinner-border" /></div>;
  if (!access.list.view && !access.apply.view) return null;   // no transfer permission: the page shows nothing here
  if (access.isEmployee) {
    if (err) return <div className="alert alert-danger m-3">{err}</div>;
    return employee ? <EmployeeBoard data={employee} /> : <div className="p-5 text-center"><div className="spinner-border" /></div>;
  }
  return <ManagementBoard />;
}