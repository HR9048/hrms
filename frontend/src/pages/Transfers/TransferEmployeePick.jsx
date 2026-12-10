import { useEffect, useState } from 'react';
import OrgNodePicker from '../../components/OrgNodePicker';
import { searchEmployees } from '../../api/transfers';
import { errMsg } from './TransferBits';
import { pathText, who } from './TransferUi';

/**
 * Management mode: choose the employee a transfer is raised for.
 * The server returns only employees at the user's own node or below it in the node data flow
 * (never parent nodes or other branches); the node picker here only narrows that list.
 * `lookups` = form.employeeScope (the same shape useOrgScope returns).
 */
export default function EmployeePick({ lookups, value, onChange, disabled }) {
  const [nodeId, setNodeId] = useState(null);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (q.trim().length < 2 && !nodeId) { setRows([]); setErr(''); return undefined; }
    const h = setTimeout(async () => {
      setBusy(true);
      try {
        setRows(await searchEmployees({ search: q.trim() || undefined, nodeId: nodeId || undefined }));
        setErr('');
      } catch (e) {
        setRows([]);
        setErr(errMsg(e));
      } finally {
        setBusy(false);
      }
    }, 300);
    return () => clearTimeout(h);
  }, [q, nodeId]);

  if (value) {
    return (
      <div className="input-group">
        <input className="form-control" readOnly value={`${who(value)}${value.designation ? ` · ${value.designation}` : ''}`} />
        {!disabled && <button type="button" className="btn btn-outline-secondary" onClick={() => onChange(null)}>Change</button>}
      </div>
    );
  }

  return (
    <div>
      {lookups && (
        <div className="mb-2">
          <div className="form-text mb-1">Optional: narrow the list to a place you manage</div>
          <OrgNodePicker filter lookups={lookups} value={nodeId} onChange={(id) => setNodeId(id)} />
        </div>
      )}
      <div className="position-relative">
        <input className="form-control" placeholder="Search by employee code or name (min 2 characters)" value={q} disabled={disabled} onChange={(e) => setQ(e.target.value)} />
        {busy && <span className="spinner-border spinner-border-sm position-absolute" style={{ right: 12, top: 11 }} />}
      </div>
      {err && <div className="text-danger small mt-1">{err}</div>}
      {rows.length > 0 && (
        <div className="list-group mt-1" style={{ maxHeight: 280, overflow: 'auto' }}>
          {rows.map((p) => {
            const blocked = p.openRequest === true || p.openRequest === 1;
            return (
              <button type="button" key={p.id} disabled={blocked} className="list-group-item list-group-item-action" onClick={() => { onChange(p); setQ(''); setRows([]); }}>
                <div className="d-flex justify-content-between">
                  <span className="fw-semibold">{p.name} <small className="text-muted">({p.code})</small></span>
                  {blocked && <span className="badge text-bg-warning">Transfer in progress</span>}
                </div>
                <small className="text-muted">{[p.designation, pathText(p.path) || p.place].filter(Boolean).join(' · ')}</small>
              </button>
            );
          })}
        </div>
      )}
      {!busy && rows.length === 0 && (q.trim().length >= 2 || nodeId) && !err && <div className="text-muted small mt-1">No employee found inside your permitted places.</div>}
    </div>
  );
}