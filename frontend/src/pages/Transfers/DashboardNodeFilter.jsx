import { useMemo, useState } from 'react';
import { Modal } from './TransferUi';

/**
 * The place tree for the dashboard filter, built from the scoped lookups the server sends (the user's data flow only).
 * The corporation / root node is never offered: the first choice is the level below it.
 */
export function buildTree(lookups) {
  const nodes = lookups?.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map();
  nodes.forEach((n) => {
    const k = n.parentId != null && byId.has(n.parentId) ? n.parentId : null;
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(n);
  });
  const roots = nodes.filter((n) => n.isRoot);
  const top = roots.length ? roots.flatMap((r) => children.get(r.id) || []) : (children.get(null) || []);
  return { byId, children, top };
}

/** By default the user's own (end) node is selected: the path from the first level down to it. */
export function defaultChain(lookups) {
  const { byId } = buildTree(lookups);
  const home = (lookups?.nodes || []).find((n) => n.isHome);
  const chain = [];
  let cur = home;
  while (cur && !cur.isRoot) {
    chain.unshift(cur.id);
    cur = cur.parentId != null ? byId.get(cur.parentId) : null;
  }
  return chain;
}

export const chainNames = (lookups, chain) => {
  const { byId } = buildTree(lookups);
  return chain.map((id) => byId.get(id)?.name).filter(Boolean);
};

/** Cascading selects: parent place -> child place -> ...; every level has an "All" choice. */
export default function DashboardNodeFilter({ lookups, chain, onApply, onClose }) {
  const tree = useMemo(() => buildTree(lookups), [lookups]);
  const typeName = useMemo(() => new Map((lookups?.nodeTypes || []).map((t) => [t.id, t.name])), [lookups]);
  const [sel, setSel] = useState(chain);

  const levels = [];
  for (let i = 0; i <= sel.length; i++) {
    const opts = i === 0 ? tree.top : tree.children.get(sel[i - 1]) || [];
    if (opts.length === 0) break;
    levels.push({ i, opts });
  }

  return (
    <Modal
      title="Filter the dashboard by place"
      onClose={onClose}
      footer={(
        <>
          <button className="btn btn-outline-secondary me-auto" onClick={() => { setSel([]); }}>All my places</button>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={() => onApply(sel)}>Show</button>
        </>
      )}
    >
      <p className="small text-muted">Only the places in your data flow are listed. Choose a place, then a place under it; "All" means everything under the previous choice.</p>
      <div className="row g-3">
        {levels.map(({ i, opts }) => (
          <div className="col-md-6" key={i}>
            <label className="form-label small text-muted mb-1">{typeName.get(opts[0].typeId) || (i === 0 ? 'Parent place' : 'Place')}</label>
            <select className="form-select" value={sel[i] ?? ''} onChange={(e) => setSel(sel.slice(0, i).concat(e.target.value ? [Number(e.target.value)] : []))}>
              <option value="">All</option>
              {opts.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </div>
        ))}
        {levels.length === 0 && <div className="text-muted">No places to choose from: the dashboard covers your whole data flow.</div>}
      </div>
    </Modal>
  );
}