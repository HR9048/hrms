import { useCallback, useEffect, useMemo, useState } from 'react';
import Swal from 'sweetalert2';
import { cloneForm, deleteForm, deleteFormField, getFormDef, listFormFields, listForms, saveForm, saveFormField } from '../../api/transfers';
import { errMsg } from './TransferBits';
import DynamicForm, { emptyAnswers } from './TransferDynamicForm';
import { Modal } from './TransferUi';

const TYPES = [
  ['TEXT', 'Text'], ['TEXTAREA', 'Text area'], ['NUMBER', 'Number'], ['DATE', 'Date'],
  ['DROPDOWN', 'Dropdown'], ['RADIO', 'Radio buttons'], ['CHECKBOX', 'Checkboxes'], ['FILE', 'File attachment'],
];
const TYPE_LABEL = Object.fromEntries(TYPES);
const TYPE_ICON = { TEXT: 'bi-fonts', TEXTAREA: 'bi-text-paragraph', NUMBER: 'bi-123', DATE: 'bi-calendar-date', DROPDOWN: 'bi-menu-button-wide', RADIO: 'bi-record-circle', CHECKBOX: 'bi-check2-square', FILE: 'bi-paperclip' };
const HAS_OPTIONS = ['DROPDOWN', 'RADIO', 'CHECKBOX'];

const blankField = () => ({ id: null, key: '', label: '', type: 'TEXT', placeholder: '', helpText: '', defaultRequired: false, isActive: true, options: [], validation: {} });
const blankForm = () => ({ id: null, name: '', description: '', isActive: true, items: [] });

const optionsToText = (opts) => (opts || []).map((o) => (o.label && o.label !== o.value ? `${o.value}|${o.label}` : o.value)).join('\n');
const textToOptions = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [v, ...rest] = l.split('|'); const value = v.trim(); return { value, label: rest.join('|').trim() || value }; });
const num = (v) => (v === '' || v == null ? null : Number(v));

/* ---------------------------------------------------------------- field editor (library) */
function FieldEditor({ initial, canSave, onClose, onSaved }) {
  const [fe, setFe] = useState({ ...initial, validation: { ...(initial.validation || {}) } });
  const [optText, setOptText] = useState(optionsToText(initial.options));
  const [busy, setBusy] = useState(false);
  const isNew = !initial.id;
  const set = (patch) => setFe((x) => ({ ...x, ...patch }));
  const setV = (patch) => setFe((x) => ({ ...x, validation: { ...x.validation, ...patch } }));
  const v = fe.validation || {};
  const t = fe.type;

  const save = async () => {
    setBusy(true);
    try {
      const payload = {
        key: isNew ? fe.key.trim() : undefined,
        label: fe.label.trim(),
        type: fe.type,
        placeholder: fe.placeholder || null,
        helpText: fe.helpText || null,
        defaultRequired: !!fe.defaultRequired,
        isActive: fe.isActive,
        options: HAS_OPTIONS.includes(t) ? textToOptions(optText) : [],
        validation: v,
      };
      const r = await saveFormField(fe.id, payload);
      onSaved(r);
    } catch (e) {
      Swal.fire('Unable to save the field', errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'New field' : `Field: ${initial.label}`}
      onClose={onClose}
      size="modal-lg"
      footer={(
        <>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !canSave} onClick={save}>{busy && <span className="spinner-border spinner-border-sm me-1" />}Save field</button>
        </>
      )}
    >
      <div className="row g-3">
        <div className="col-md-6">
          <label className="form-label small mb-1">Label (shown to the applicant)</label>
          <input className="form-control form-control-sm" value={fe.label} onChange={(e) => set({ label: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label small mb-1">Key {isNew ? '' : '(cannot be changed)'}</label>
          <input className="form-control form-control-sm font-monospace" disabled={!isNew} placeholder="e.g. spouse_office" value={fe.key} onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
        </div>
        <div className="col-md-6">
          <label className="form-label small mb-1">Field type</label>
          <select className="form-select form-select-sm" value={t} onChange={(e) => set({ type: e.target.value })}>
            {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="col-md-6 d-flex align-items-end gap-3">
          <label className="form-check small mb-1"><input type="checkbox" className="form-check-input" checked={fe.defaultRequired} onChange={(e) => set({ defaultRequired: e.target.checked })} /><span className="form-check-label">Required by default</span></label>
          <label className="form-check small mb-1"><input type="checkbox" className="form-check-input" checked={fe.isActive} onChange={(e) => set({ isActive: e.target.checked })} /><span className="form-check-label">Field is on</span></label>
        </div>
        <div className="col-md-6">
          <label className="form-label small mb-1">Placeholder</label>
          <input className="form-control form-control-sm" value={fe.placeholder || ''} onChange={(e) => set({ placeholder: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label small mb-1">Help text</label>
          <input className="form-control form-control-sm" value={fe.helpText || ''} onChange={(e) => set({ helpText: e.target.value })} />
        </div>

        {HAS_OPTIONS.includes(t) && (
          <div className="col-12">
            <label className="form-label small mb-1">Options (one per line; use <code>value|label</code> to show a different label){t === 'CHECKBOX' ? ' — leave empty for a single tick box' : ''}</label>
            <textarea className="form-control form-control-sm font-monospace" rows={5} value={optText} onChange={(e) => setOptText(e.target.value)} />
          </div>
        )}

        {(t === 'TEXT' || t === 'TEXTAREA') && (
          <>
            <div className="col-md-3"><label className="form-label small mb-1">Minimum length</label><input type="number" min="0" className="form-control form-control-sm" value={v.minLength ?? ''} onChange={(e) => setV({ minLength: num(e.target.value) })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Maximum length</label><input type="number" min="1" className="form-control form-control-sm" value={v.maxLength ?? ''} onChange={(e) => setV({ maxLength: num(e.target.value) })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Pattern (regex)</label><input className="form-control form-control-sm font-monospace" value={v.pattern || ''} onChange={(e) => setV({ pattern: e.target.value || null })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Pattern message</label><input className="form-control form-control-sm" value={v.patternMessage || ''} onChange={(e) => setV({ patternMessage: e.target.value || null })} /></div>
          </>
        )}
        {t === 'NUMBER' && (
          <>
            <div className="col-md-3"><label className="form-label small mb-1">Minimum</label><input type="number" className="form-control form-control-sm" value={v.min ?? ''} onChange={(e) => setV({ min: num(e.target.value) })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Maximum</label><input type="number" className="form-control form-control-sm" value={v.max ?? ''} onChange={(e) => setV({ max: num(e.target.value) })} /></div>
            <div className="col-md-4 d-flex align-items-end"><label className="form-check small mb-1"><input type="checkbox" className="form-check-input" checked={!!v.integerOnly} onChange={(e) => setV({ integerOnly: e.target.checked })} /><span className="form-check-label">Whole numbers only</span></label></div>
          </>
        )}
        {t === 'DATE' && (
          <>
            <div className="col-md-3"><label className="form-label small mb-1">Earliest date</label><input type="date" className="form-control form-control-sm" value={v.minDate || ''} onChange={(e) => setV({ minDate: e.target.value || null })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Latest date</label><input type="date" className="form-control form-control-sm" value={v.maxDate || ''} onChange={(e) => setV({ maxDate: e.target.value || null })} /></div>
          </>
        )}
        {t === 'CHECKBOX' && textToOptions(optText).length > 0 && (
          <>
            <div className="col-md-3"><label className="form-label small mb-1">Choose at least</label><input type="number" min="0" className="form-control form-control-sm" value={v.minSelected ?? ''} onChange={(e) => setV({ minSelected: num(e.target.value) })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Choose at most</label><input type="number" min="1" className="form-control form-control-sm" value={v.maxSelected ?? ''} onChange={(e) => setV({ maxSelected: num(e.target.value) })} /></div>
          </>
        )}
        {t === 'FILE' && (
          <>
            <div className="col-md-6"><label className="form-label small mb-1">Allowed file types (comma separated)</label><input className="form-control form-control-sm" placeholder="pdf, jpg, png" value={v.allowedExt || ''} onChange={(e) => setV({ allowedExt: e.target.value || null })} /></div>
            <div className="col-md-3"><label className="form-label small mb-1">Maximum size (MB)</label><input type="number" min="0" className="form-control form-control-sm" value={v.maxSizeMb ?? ''} onChange={(e) => setV({ maxSizeMb: num(e.target.value) })} /></div>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- the builder */
export default function TransferFormBuilder({ access, onChanged }) {
  const a = access || { view: false, add: false, edit: false, delete: false };
  const [fields, setFields] = useState([]);
  const [forms, setForms] = useState([]);
  const [form, setForm] = useState(null);          // the form being designed
  const [fieldEdit, setFieldEdit] = useState(null);
  const [search, setSearch] = useState('');
  const [overIndex, setOverIndex] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState({});

  const load = useCallback(async () => {
    const [f, fr] = await Promise.all([listFormFields(), listForms()]);
    setFields(f);
    setForms(fr);
    return fr;
  }, []);
  useEffect(() => { load().catch((e) => Swal.fire('Unable to load', errMsg(e), 'error')); }, [load]);

  const byId = useMemo(() => Object.fromEntries(fields.map((x) => [x.id, x])), [fields]);
  const canSaveForm = form ? (form.id ? a.edit : a.add) : false;

  const openForm = async (id) => {
    if (!id) { setForm(null); return; }
    try {
      const d = await getFormDef(id);
      setForm({ id: d.id, name: d.name, description: d.description || '', isActive: d.isActive, items: d.items.map((i) => ({ fieldId: i.fieldId, required: i.required === true || i.required === 1 })) });
    } catch (e) { Swal.fire('Unable to open the form', errMsg(e), 'error'); }
  };

  // ---- designing: add / move / remove
  const addField = (fieldId, at) => {
    if (!form) { Swal.fire({ icon: 'info', title: 'Select a form or press "New form" first' }); return; }
    if (form.items.some((i) => i.fieldId === fieldId)) { Swal.fire({ icon: 'info', title: 'This field is already in the form', timer: 1300, showConfirmButton: false }); return; }
    const items = [...form.items];
    items.splice(at == null ? items.length : at, 0, { fieldId, required: !!byId[fieldId]?.defaultRequired });
    setForm({ ...form, items });
  };
  const moveItem = (from, to) => {
    const items = [...form.items];
    const [it] = items.splice(from, 1);
    items.splice(to > from ? to - 1 : to, 0, it);
    setForm({ ...form, items });
  };
  const onDrop = (e, at) => {
    e.preventDefault();
    e.stopPropagation();
    setOverIndex(null);
    if (!canSaveForm) return;
    const data = e.dataTransfer.getData('text/plain');
    if (data.startsWith('lib:')) addField(Number(data.slice(4)), at);
    else if (data.startsWith('item:')) moveItem(Number(data.slice(5)), at == null ? form.items.length : at);
  };
  const setItem = (i, patch) => setForm({ ...form, items: form.items.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  const removeItem = (i) => setForm({ ...form, items: form.items.filter((_, k) => k !== i) });

  // ---- form actions
  const save = async () => {
    setBusy(true);
    try {
      const r = await saveForm(form.id, { name: form.name, description: form.description || null, isActive: form.isActive, items: form.items });
      await load();
      const id = form.id || r.id;
      await openForm(id);
      onChanged?.();
      Swal.fire({ icon: 'success', title: 'Saved', text: r.message, timer: 1600, showConfirmButton: false });
    } catch (e) { Swal.fire('Unable to save the form', errMsg(e), 'error'); }
    finally { setBusy(false); }
  };
  const clone = async () => {
    try { const r = await cloneForm(form.id); await load(); await openForm(r.id); onChanged?.(); } catch (e) { Swal.fire('Unable to copy', errMsg(e), 'error'); }
  };
  const remove = async () => {
    const c = await Swal.fire({ title: `Delete "${form.name}"?`, icon: 'warning', showCancelButton: true, confirmButtonText: 'Delete', confirmButtonColor: '#dc3545' });
    if (!c.isConfirmed) return;
    try { const r = await deleteForm(form.id); setForm(null); await load(); onChanged?.(); Swal.fire({ icon: 'info', title: r.message || 'Done' }); }
    catch (e) { Swal.fire('Cannot delete', errMsg(e), 'error'); }
  };
  const removeField = async (fld) => {
    const c = await Swal.fire({ title: `Delete the field "${fld.label}"?`, icon: 'warning', showCancelButton: true, confirmButtonText: 'Delete', confirmButtonColor: '#dc3545' });
    if (!c.isConfirmed) return;
    try { await deleteFormField(fld.id); await load(); } catch (e) { Swal.fire('Cannot delete', errMsg(e), 'error'); }
  };

  // ---- live preview
  const schema = useMemo(() => ({
    fields: (form?.items || []).filter((i) => byId[i.fieldId]).map((i) => ({ ...byId[i.fieldId], required: i.required })),
  }), [form, byId]);
  useEffect(() => { setPreviewAnswers(emptyAnswers(schema)); }, [form?.items?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = fields.filter((x) => !search.trim() || `${x.label} ${x.key}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="row g-3">
      {/* ------------------------------------------------ field library */}
      <div className="col-lg-4">
        <div className="card h-100">
          <div className="card-header d-flex align-items-center gap-2">
            <span className="fw-semibold">Field library</span>
            {a.add && <button className="btn btn-sm btn-primary ms-auto" onClick={() => setFieldEdit(blankField())}><i className="bi bi-plus-lg" /> New field</button>}
          </div>
          <div className="card-body p-2">
            <input className="form-control form-control-sm mb-2" placeholder="Search fields…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="small text-muted mb-2">Create a field once, then drag it into any form (or press +).</div>
            <div style={{ maxHeight: 520, overflow: 'auto' }}>
              {shown.map((x) => (
                <div key={x.id} className={`border rounded p-2 mb-1 d-flex align-items-center gap-2 ${x.isActive ? '' : 'opacity-50'}`}
                  draggable={canSaveForm && x.isActive}
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', `lib:${x.id}`); e.dataTransfer.effectAllowed = 'copy'; }}
                  style={{ cursor: canSaveForm && x.isActive ? 'grab' : 'default' }}>
                  <i className={`bi ${TYPE_ICON[x.type] || 'bi-input-cursor'} text-primary`} />
                  <div className="flex-grow-1" style={{ minWidth: 0 }}>
                    <div className="small fw-semibold text-truncate">{x.label}{x.defaultRequired && <span className="text-danger"> *</span>}</div>
                    <div className="text-muted" style={{ fontSize: 11 }}>{TYPE_LABEL[x.type]} · {x.key}{x.usedIn ? ` · in ${x.usedIn} form(s)` : ''}</div>
                  </div>
                  {canSaveForm && x.isActive && <button className="btn btn-sm btn-outline-primary py-0" title="Add to form" onClick={() => addField(x.id)}>+</button>}
                  {(a.edit || a.view) && <button className="btn btn-sm btn-outline-secondary py-0" title={a.edit ? 'Edit field' : 'View field'} onClick={() => setFieldEdit(x)}><i className="bi bi-pencil" /></button>}
                  {a.delete && <button className="btn btn-sm btn-outline-danger py-0" title="Delete field" onClick={() => removeField(x)}><i className="bi bi-trash" /></button>}
                </div>
              ))}
              {shown.length === 0 && <div className="text-muted small text-center py-3">No fields yet.</div>}
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------ form designer */}
      <div className="col-lg-8">
        <div className="card">
          <div className="card-header d-flex flex-wrap align-items-center gap-2">
            <span className="fw-semibold">Form</span>
            <select className="form-select form-select-sm w-auto" value={form?.id || ''} onChange={(e) => openForm(Number(e.target.value) || null)}>
              <option value="">{form && !form.id ? 'New form (not saved)' : '— Select a form —'}</option>
              {forms.map((x) => <option key={x.id} value={x.id}>{x.name}{x.isActive ? '' : ' (off)'}</option>)}
            </select>
            {a.add && <button className="btn btn-sm btn-outline-primary" onClick={() => setForm(blankForm())}><i className="bi bi-plus-lg" /> New form</button>}
            {form?.id && a.add && <button className="btn btn-sm btn-outline-secondary" onClick={clone}><i className="bi bi-files" /> Copy</button>}
            {form?.id && a.delete && <button className="btn btn-sm btn-outline-danger ms-auto" onClick={remove}><i className="bi bi-trash" /> Delete</button>}
          </div>

          {!form ? (
            <div className="card-body text-muted">Select a form to edit it, or create a new one. Forms are reusable: assign the same form to several transfer types, or give each type its own.</div>
          ) : (
            <div className="card-body">
              <div className="row g-2 mb-3">
                <div className="col-md-5"><label className="form-label small mb-1">Form name</label><input className="form-control form-control-sm" disabled={!canSaveForm} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="col-md-5"><label className="form-label small mb-1">Description</label><input className="form-control form-control-sm" disabled={!canSaveForm} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
                <div className="col-md-2 d-flex align-items-end"><label className="form-check small mb-1"><input type="checkbox" className="form-check-input" disabled={!canSaveForm} checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /><span className="form-check-label">Form is on</span></label></div>
              </div>

              <div className="small text-muted mb-1">Drag fields here to add them; drag a row to reorder.</div>
              <div className="border rounded p-2 bg-body-tertiary" style={{ minHeight: 120 }}
                onDragOver={(e) => { if (canSaveForm) e.preventDefault(); }} onDrop={(e) => onDrop(e, null)}>
                {form.items.map((it, i) => {
                  const fld = byId[it.fieldId];
                  return (
                    <div key={it.fieldId}>
                      {overIndex === i && <div className="border-top border-primary border-2 mb-1" />}
                      <div className="border rounded bg-body p-2 mb-1 d-flex align-items-center gap-2"
                        draggable={canSaveForm}
                        onDragStart={(e) => { e.dataTransfer.setData('text/plain', `item:${i}`); e.dataTransfer.effectAllowed = 'move'; }}
                        onDragOver={(e) => { if (canSaveForm) { e.preventDefault(); setOverIndex(i); } }}
                        onDragLeave={() => setOverIndex(null)}
                        onDrop={(e) => onDrop(e, i)}>
                        <i className="bi bi-grip-vertical text-muted" style={{ cursor: canSaveForm ? 'grab' : 'default' }} />
                        <i className={`bi ${TYPE_ICON[fld?.type] || 'bi-input-cursor'} text-primary`} />
                        <div className="flex-grow-1">
                          <div className="small fw-semibold">{fld?.label || `Field #${it.fieldId}`}{fld && !fld.isActive && <span className="badge text-bg-warning ms-2">off</span>}</div>
                          <div className="text-muted" style={{ fontSize: 11 }}>{fld ? `${TYPE_LABEL[fld.type]} · ${fld.key}` : 'missing'}</div>
                        </div>
                        <label className="form-check small mb-0"><input type="checkbox" className="form-check-input" disabled={!canSaveForm} checked={it.required} onChange={(e) => setItem(i, { required: e.target.checked })} /><span className="form-check-label">Required</span></label>
                        {canSaveForm && (
                          <div className="btn-group btn-group-sm">
                            <button className="btn btn-outline-secondary py-0" disabled={i === 0} onClick={() => moveItem(i, i - 1)}><i className="bi bi-arrow-up" /></button>
                            <button className="btn btn-outline-secondary py-0" disabled={i === form.items.length - 1} onClick={() => moveItem(i, i + 2)}><i className="bi bi-arrow-down" /></button>
                            <button className="btn btn-outline-danger py-0" onClick={() => removeItem(i)}><i className="bi bi-x" /></button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {form.items.length === 0 && <div className="text-center text-muted py-4">Drop fields here</div>}
              </div>

              <div className="d-flex gap-2 mt-3">
                <button className="btn btn-sm btn-outline-secondary" onClick={() => setShowPreview((x) => !x)}><i className="bi bi-eye" /> {showPreview ? 'Hide' : 'Show'} preview</button>
                {canSaveForm && <button className="btn btn-primary btn-sm ms-auto" disabled={busy} onClick={save}>{busy && <span className="spinner-border spinner-border-sm me-1" />}Save form</button>}
              </div>
              {!canSaveForm && <div className="small text-muted mt-2">You can view this form but you do not have permission to change it.</div>}

              {showPreview && (
                <div className="border rounded p-3 mt-3">
                  <div className="small text-muted mb-2">Preview (nothing is saved)</div>
                  {schema.fields.length === 0 ? <div className="text-muted small">No fields yet.</div>
                    : <DynamicForm schema={schema} answers={previewAnswers} onChange={(k, v) => setPreviewAnswers((p) => ({ ...p, [k]: v }))} />}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {fieldEdit && (
        <FieldEditor
          initial={fieldEdit}
          canSave={fieldEdit.id ? a.edit : a.add}
          onClose={() => setFieldEdit(null)}
          onSaved={async () => { setFieldEdit(null); await load(); onChanged?.(); }}
        />
      )}
    </div>
  );
}