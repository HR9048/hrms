import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Swal from 'sweetalert2';
import { uploadFile, deleteFile } from '../../api/files';
import { getTransferForm, checkTransfer, submitTransfer } from '../../api/transfers';
import { errMsg, fmtDate, CheckList } from './TransferBits';
import DestPicker from './TransferDest';
import EmployeePick from './TransferEmployeePick';
import DynamicForm, { answersPayload, clientErrors, emptyAnswers } from './TransferDynamicForm';
import { DocPicker, PersonPick, fileProblem, nm, pathText, transferFolder, who } from './TransferUi';

const EMPTY = {
  typeKey: '',
  categoryKey: '',
  toNodeId: null,
  toDepartmentId: '',
  toDesignationId: '',
  windowId: '',
  reason: '',
};

export default function TransferNew() {
  const nav = useNavigate();
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [f, setF] = useState(EMPTY);
  const [employee, setEmployee] = useState(null);
  const [partner, setPartner] = useState(null);
  const [docs, setDocs] = useState([]);
  const [answers, setAnswers] = useState({});
  const [formErrors, setFormErrors] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(null); // { current, total, name } while the files are being sent on submit
  // files uploaded during a submit that has not (yet) saved - reused on retry, cleaned up when the page is left
  // (same pattern as the employee create page)
  const uploadedRef = useRef({});
  useEffect(() => () => {
    Object.values(uploadedRef.current).forEach((u) => deleteFile('secure', u.fileId).catch(() => { }));
    uploadedRef.current = {};
  }, []);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);

  useEffect(() => {
    (async () => {
      try {
        const r = await getTransferForm();
        setForm(r);
        // employee mode: the logged-in employee is fixed. Management mode: the user picks an employee (nothing preselected).
        if (r?.me && !r.canRaiseForOthers) setEmployee({ id: r.me.employeeId, name: r.me.person?.name, code: r.me.person?.code, path: r.me.path, departmentId: r.me.departmentId, designationId: r.me.designationId });
      } catch (e) {
        setLoadErr(errMsg(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const canPick = !!form?.canRaiseForOthers;
  const type = useMemo(() => form?.types?.find((t) => t.typeKey === f.typeKey), [form, f.typeKey]);
  const category = useMemo(() => form?.categories?.find((c) => c.categoryKey === f.categoryKey), [form, f.categoryKey]);
  const windows = useMemo(
    () => (form?.windows || []).filter((w) => !w.typeKey || String(w.typeKey).toLowerCase() === String(f.typeKey).toLowerCase()),
    [form, f.typeKey]
  );
  const selectedWindow = windows.find((w) => String(w.id) === String(f.windowId));
  const mode = type?.procMode;
  // the policy type decides: NONE = not shown, OPTIONAL = may be left empty, REQUIRED = must be chosen (never for an exchange)
  const deptMode = mode === 'MUTUAL' ? 'NONE' : type?.deptChange || 'NONE';
  const desigMode = mode === 'MUTUAL' ? 'NONE' : type?.desigChange || 'NONE';
  // the employee's present department / designation are not offered as a "new" value
  const deptOptions = (form?.departments || []).filter((d) => String(d.id) !== String(employee?.departmentId ?? ''));
  const desigOptions = (form?.designations || []).filter((d) => String(d.id) !== String(employee?.designationId ?? ''));

  // the reason category's form wins, then the window's form, then the transfer type's form
  const formId = category?.formId ?? selectedWindow?.formId ?? type?.formId ?? null;
  const schema = useMemo(() => (formId ? form?.forms?.find((x) => x.formId === formId) || null : null), [form, formId]);
  useEffect(() => {
    setAnswers(emptyAnswers(schema));
    setFormErrors({});
  }, [schema?.formId]); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = (patch) => {
    setF((p) => ({ ...p, ...patch }));
    setResult(null);
  };
  const setAnswer = (key, value) => {
    setAnswers((a) => ({ ...a, [key]: value }));
    setFormErrors((e) => ({ ...e, [key]: undefined }));
    setResult(null);
  };

  useEffect(() => {
    if (!category?.docLabel) return;
    setDocs((d) => (d.some((x) => x.file) ? d : [{ label: category.docLabel, file: null }]));
  }, [category?.categoryKey]); // eslint-disable-line

  const missing = () => {
    if (!employee) return 'Select the employee';
    if (!f.typeKey) return 'Select the transfer type';
    if (type?.needsCategory && !f.categoryKey) return 'Select the reason category';
    if (mode === 'MUTUAL' && !partner) return 'Select the exchange partner';
    if (mode === 'MUTUAL' && partner?.id === employee?.id) return 'Partner must be a different employee';
    if (mode === 'WINDOW' && !f.windowId) return 'Select an application window';
    if (mode !== 'MUTUAL' && !f.toNodeId) return 'Select the final destination (a place with no sub-places)';
    if (deptMode === 'REQUIRED' && !f.toDepartmentId) return 'Select the new department';
    if (desigMode === 'REQUIRED' && !f.toDesignationId) return 'Select the new designation';
    if (!f.reason.trim()) return 'Enter the reason';
    if (schema) {
      const ce = clientErrors(schema, answers);
      if (Object.keys(ce).length) { setFormErrors(ce); return 'Complete the highlighted form fields'; }
    }
    return '';
  };

  const body = (documents, answerPayload) => ({
    employeeId: employee?.id,
    partnerId: mode === 'MUTUAL' ? partner?.id ?? null : null,
    typeKey: f.typeKey,
    categoryKey: type?.needsCategory ? f.categoryKey : null,
    toNodeId: mode === 'MUTUAL' ? 0 : f.toNodeId,   // the server ignores it for an exchange (the partner's place is used)
    toDepartmentId: deptMode !== 'NONE' && f.toDepartmentId ? Number(f.toDepartmentId) : null,
    toDesignationId: desigMode !== 'NONE' && f.toDesignationId ? Number(f.toDesignationId) : null,
    windowId: f.windowId ? Number(f.windowId) : null,
    requestedDate: null,   // the server stamps the request with the current date and time
    reason: f.reason.trim(),
    documents,
    answers: answerPayload,
  });

  const docMeta = () => docs.filter((d) => d.label || d.file).map((d) => ({ label: d.label, fileId: '', fileName: d.file?.name || d.fileName || '' }));
  const toMap = (list) => Object.fromEntries((list || []).map((x) => [x.key, x.message]));

  const check = async () => {
    const m = missing();
    if (m) return Swal.fire({ icon: 'warning', title: m });
    setBusy(true);
    try {
      const r = await checkTransfer(body(docMeta(), answersPayload(schema, answers)));
      setFormErrors(toMap(r.formErrors));
      setResult(r);
    } catch (e) {
      setResult(null);
      Swal.fire({ icon: 'error', title: 'Check failed', text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  // one by one, ONLY when the form is confirmed; a file already uploaded for the same selection is reused (retry after a failed save)
  async function uploadPending() {
    const jobs = [];
    docs.forEach((d, i) => { if (d.file) jobs.push({ key: `doc.${i}`, file: d.file }); });
    (schema?.fields || []).forEach((fld) => {
      const v = answers[fld.key];
      if (fld.type === 'FILE' && v?.file) jobs.push({ key: `form.${fld.key}`, file: v.file });
    });

    for (const [k, u] of Object.entries(uploadedRef.current)) {
      if (!jobs.some((j) => j.key === k && j.file === u.file)) {
        deleteFile('secure', u.fileId).catch(() => { });
        delete uploadedRef.current[k];
      }
    }

    let n = 0;
    for (const j of jobs) {
      n += 1;
      if (uploadedRef.current[j.key]) continue;
      const bad = fileProblem(j.file);
      if (bad) throw new Error(`"${j.file.name}": ${bad}`);
      setUploading({ current: n, total: jobs.length, name: j.file.name });
      try {
        // private store, folder transfer_docs/<current year> (created by the file server when missing)
        const res = await uploadFile(j.file, { type: 'secure', category: transferFolder() });
        uploadedRef.current[j.key] = { file: j.file, fileId: res.fileId, fileName: res.originalFileName || j.file.name };
      } catch (err) {
        throw new Error(`Could not upload "${j.file.name}": ${errMsg(err)}`);
      }
    }
    setUploading(null);
  }

  const submit = async () => {
    const m = missing();
    if (m) return Swal.fire({ icon: 'warning', title: m });
    const ok = await Swal.fire({ icon: 'question', title: 'Submit transfer request?', showCancelButton: true, confirmButtonText: 'Submit' });
    if (!ok.isConfirmed) return;
    setBusy(true);
    try {
      await uploadPending();

      // the documents and the form's file answers now carry their uploaded file ids
      const documents = docs
        .map((d, i) => {
          const u = d.file ? uploadedRef.current[`doc.${i}`] : null;
          if (u) return { label: d.label, fileId: u.fileId, fileName: u.fileName };
          return d.label || d.fileId ? { label: d.label, fileId: d.fileId || null, fileName: d.fileName || null } : null;
        })
        .filter(Boolean);
      const payload = answersPayload(schema, answers);
      (schema?.fields || []).forEach((fld) => {
        const u = uploadedRef.current[`form.${fld.key}`];
        if (fld.type === 'FILE' && u) payload[fld.key] = { fileId: u.fileId, fileName: u.fileName };
      });

      const r = await submitTransfer(body(documents, payload));
      uploadedRef.current = {};   // saved: the files stay on the file server
      Swal.fire({ icon: 'success', title: 'Request submitted', timer: 1400, showConfirmButton: false });
      nav(`/transfers/${r.id}`);
    } catch (e) {
      const fe = e?.response?.data?.checks?.formErrors;
      if (fe) setFormErrors(toMap(fe));
      Swal.fire({ icon: 'error', title: 'Could not submit', text: errMsg(e) });
    } finally {
      setUploading(null);
      setBusy(false);
    }
  };

  if (loading) return <div className="p-4 text-center"><div className="spinner-border" /></div>;
  if (loadErr) return <div className="alert alert-danger m-3">{loadErr}</div>;
  if (!form?.policy) return <div className="alert alert-warning m-3">No transfer policy is active yet. Ask an administrator to finalize a transfer policy first.</div>;
  if (form.mode === 'NONE') return <div className="alert alert-info m-3">This login cannot raise transfer requests. Switch to your <b>Employee</b> account (top of the menu) to apply for yourself, or ask for the Add permission on the Apply Transfer menu to raise requests for your employees.</div>;

  const hasFormErrors = (result?.formErrors || []).length > 0;

  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h4 className="mb-0"><i className="bi bi-arrow-left-right me-2" />New Transfer Request</h4>
        <Link to="/transfers/list" className="btn btn-outline-secondary btn-sm"><i className="bi bi-list-ul" /> My requests</Link>
      </div>

      <div className="row g-3">
        <div className="col-lg-7">
          <div className="card shadow-sm">
            <div className="card-body">
              <div className="row g-3">
                <div className="col-12">
                  <label className="form-label">{canPick ? 'Employee' : 'Employee (yourself)'}</label>
                  {canPick ? (
                    <EmployeePick lookups={form.employeeScope} value={employee} onChange={(p) => { setEmployee(p); setF((x) => ({ ...x, toDepartmentId: '', toDesignationId: '' })); setResult(null); }} />
                  ) : (
                    <>
                      <input className="form-control" readOnly value={employee ? who(employee) : ''} />
                      <div className="form-text">You can raise a request only for yourself.</div>
                      {!form.me && <div className="text-danger small mt-1">Your login is not linked to an employee record.</div>}
                    </>
                  )}
                  {canPick && <div className="form-text">You can choose only employees at your own place or below it. Employees of parent places are not available.</div>}
                  {form.types.length === 0 && <div className="form-text text-danger">No transfer type can be raised from your login.</div>}
                </div>

                {employee?.path && (
                  <div className="col-12">
                    <label className="form-label">Present place (From)</label>
                    <input className="form-control" readOnly value={pathText(employee.path)} />
                  </div>
                )}

                <div className="col-md-6">
                  <label className="form-label">Transfer type</label>
                  <select className="form-select" value={f.typeKey} onChange={(e) => { setPartner(null); upd({ typeKey: e.target.value, categoryKey: '', windowId: '', toNodeId: null, toDepartmentId: '', toDesignationId: '' }); }}>
                    <option value="">— Select —</option>
                    {form.types.map((t) => <option key={t.typeKey} value={t.typeKey}>{t.name}</option>)}
                  </select>
                </div>

                {type?.needsCategory && (
                  <div className="col-md-6">
                    <label className="form-label">Reason category</label>
                    <select className="form-select" value={f.categoryKey} onChange={(e) => upd({ categoryKey: e.target.value })}>
                      <option value="">— Select —</option>
                      {form.categories.map((c) => <option key={c.categoryKey} value={c.categoryKey}>{c.name}</option>)}
                    </select>
                  </div>
                )}

                {f.typeKey && (mode === 'WINDOW' || windows.length > 0) && (
                  <div className="col-12">
                    <label className="form-label">Application window{mode === 'WINDOW' ? '' : ' (optional)'}</label>
                    <select className="form-select" value={f.windowId} onChange={(e) => upd({ windowId: e.target.value })}>
                      <option value="">— Select —</option>
                      {windows.map((w) => (
                        <option key={w.id} value={w.id} disabled={!w.openNow}>{w.name} ({fmtDate(w.applyFrom)} – {fmtDate(w.applyTo)}){w.openNow ? '' : ' — closed'}</option>
                      ))}
                    </select>
                    {windows.length === 0 && <div className="form-text text-danger">No window is configured for this transfer type ({(form.windows || []).length} window(s) exist for other types).</div>}
                  </div>
                )}

                {mode === 'MUTUAL' && (
                  <div className="col-12">
                    <label className="form-label">Exchange partner</label>
                    <PersonPick value={partner} onChange={(p) => { setPartner(p); setResult(null); }} />
                    <div className="form-text">The partner will be asked for consent. Each takes the other's current place.</div>
                  </div>
                )}

                {mode !== 'MUTUAL' && (
                  <div className="col-12">
                    <label className="form-label">Destination (To)</label>
                    <DestPicker key={f.typeKey} destinations={form.destinations} value={f.toNodeId} onChange={(v) => upd({ toNodeId: v })} />
                  </div>
                )}

                {deptMode !== 'NONE' && (
                  <div className="col-md-6">
                    <label className="form-label">New department{deptMode === 'REQUIRED' ? <span className="text-danger"> *</span> : <small className="text-muted"> (optional)</small>}</label>
                    <select className="form-select" value={f.toDepartmentId} onChange={(e) => upd({ toDepartmentId: e.target.value })}>
                      <option value="">{deptMode === 'REQUIRED' ? '— Select —' : '— No change —'}</option>
                      {deptOptions.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
                    </select>
                  </div>
                )}
                {desigMode !== 'NONE' && (
                  <div className="col-md-6">
                    <label className="form-label">New designation{desigMode === 'REQUIRED' ? <span className="text-danger"> *</span> : <small className="text-muted"> (optional)</small>}</label>
                    <select className="form-select" value={f.toDesignationId} onChange={(e) => upd({ toDesignationId: e.target.value })}>
                      <option value="">{desigMode === 'REQUIRED' ? '— Select —' : '— No change —'}</option>
                      {desigOptions.map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
                    </select>
                  </div>
                )}

                <div className="col-md-6">
                  <label className="form-label">Request date and time</label>
                  <input className="form-control" readOnly value={now.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} />
                  <div className="form-text">Set automatically when you submit.</div>
                </div>

                <div className="col-12">
                  <label className="form-label">Reason</label>
                  <textarea className="form-control" rows={3} value={f.reason} onChange={(e) => upd({ reason: e.target.value })} />
                </div>

                {schema && (
                  <div className="col-12">
                    <div className="border rounded p-3 bg-body-tertiary">
                      <div className="fw-semibold mb-2"><i className="bi bi-ui-checks-grid me-1" />{schema.name}</div>
                      {schema.description && <div className="small text-muted mb-2">{schema.description}</div>}
                      <DynamicForm schema={schema} answers={answers} errors={formErrors} onChange={setAnswer} />
                    </div>
                  </div>
                )}

                <div className="col-12">
                  <label className="form-label">Supporting documents{category?.docLabel ? <small className="text-muted"> — {category.docLabel}</small> : null}</label>
                  <DocPicker docs={docs} setDocs={(d) => { setDocs(d); setResult(null); }} />
                  <div className="form-text">Files are uploaded only when you submit.</div>
                </div>
              </div>
            </div>
            <div className="card-footer d-flex gap-2 justify-content-end">
              <button className="btn btn-outline-primary" disabled={busy} onClick={check}>
                {busy ? <span className="spinner-border spinner-border-sm" /> : <i className="bi bi-shield-check" />} Check eligibility
              </button>
              <button className="btn btn-primary" disabled={busy || !result || result.blocked || hasFormErrors} onClick={submit}><i className="bi bi-send" /> {uploading ? `Uploading ${uploading.current} of ${uploading.total}…` : 'Submit'}</button>
            </div>
          </div>
        </div>

        <div className="col-lg-5">
          {!result ? (
            <div className="card border-dashed">
              <div className="card-body text-muted"><i className="bi bi-info-circle me-1" />Fill the form and press <b>Check eligibility</b> to see the rule results and the approval route before submitting.</div>
            </div>
          ) : (
            <div className="card shadow-sm">
              <div className="card-header fw-semibold">{result.typeName}{result.categoryName ? ` · ${result.categoryName}` : ''}</div>
              <div className="card-body">
                {result.blocked && <div className="alert alert-danger py-2">This request is blocked by policy and cannot be submitted.</div>}
                {hasFormErrors && <div className="alert alert-danger py-2">Some fields of the request form need attention (highlighted on the left).</div>}
                {!result.blocked && result.needsRelaxation && <div className="alert alert-warning py-2">Some rules need relaxation. The approver will have to record a reason.</div>}
                {result.consentRequired && <div className="alert alert-info py-2">Consent of the other party will be requested after submission.</div>}

                <dl className="row mb-2 small">
                  <dt className="col-4">From</dt><dd className="col-8">{pathText(result.fromPath)}</dd>
                  <dt className="col-4">To</dt><dd className="col-8">{pathText(result.toPath)}</dd>
                  {result.partner && (<><dt className="col-4">Partner</dt><dd className="col-8">{who(result.partner)}</dd></>)}
                  {result.window && (<><dt className="col-4">Window</dt><dd className="col-8">{nm(result.window)}</dd></>)}
                  {result.form && (<><dt className="col-4">Form</dt><dd className="col-8">{result.form.name}</dd></>)}
                  {result.seniorityEffect && (<><dt className="col-4">Seniority</dt><dd className="col-8">{nm(result.seniorityEffect)}</dd></>)}
                </dl>

                <h6>Rule checks</h6>
                <CheckList checks={result.checks || []} />

                {Array.isArray(result.steps) && result.steps.length > 0 && (
                  <>
                    <h6 className="mt-3">Approval route</h6>
                    <ol className="small ps-3 mb-0">
                      {result.steps.map((s, i) => <li key={i}>{typeof s === 'object' ? s.name ?? s.stepName ?? s.authority : String(s)}</li>)}
                    </ol>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}