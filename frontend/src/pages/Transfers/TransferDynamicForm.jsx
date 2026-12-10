import Swal from 'sweetalert2';
import { DOC_ACCEPT, cleanupDocs, fileProblem, uploadOne } from './TransferUi';
import { fmtDate } from './TransferBits';

/* ------------------------------------------------------------------ helpers
   schema  = { fields: [{ key, label, type, placeholder, helpText, required, options:[{value,label}], validation:{} }] }
   answers = { [key]: value }   FILE answers are { file: File|null, fileId, fileName }  (the file is uploaded only on submit)
*/

export const emptyAnswers = (schema, existing = {}) => {
  const out = {};
  (schema?.fields || []).forEach((f) => {
    const v = existing?.[f.key];
    if (f.type === 'FILE') out[f.key] = v && typeof v === 'object' ? { file: null, fileId: v.fileId || null, fileName: v.fileName || '' } : { file: null, fileId: null, fileName: '' };
    else if (f.type === 'CHECKBOX') out[f.key] = (f.options || []).length ? (Array.isArray(v) ? v : []) : v === true;
    else out[f.key] = v ?? '';
  });
  return out;
};

// plain JSON for "Check eligibility" (no upload yet: files are sent by name only)
export function answersPayload(schema, answers) {
  const out = {};
  (schema?.fields || []).forEach((f) => {
    const v = answers?.[f.key];
    if (f.type === 'FILE') {
      const name = v?.file?.name || v?.fileName;
      if (name) out[f.key] = { fileName: name, fileId: v?.fileId || null };
    } else if (f.type === 'CHECKBOX') out[f.key] = v;
    else if (v !== '' && v != null) out[f.key] = v;
  });
  return out;
}

// plain JSON for submit: new files are uploaded first. Returns the ids uploaded now so a failed submit can delete them.
export async function uploadAnswerFiles(schema, answers, cache = null) {
  const fresh = [];
  const payload = answersPayload(schema, answers);
  try {
    for (const f of schema?.fields || []) {
      if (f.type !== 'FILE') continue;
      const v = answers?.[f.key];
      if (v?.file) {
        const u = cache ? await cache.upload(v.file) : await uploadOne(v.file);
        if (!cache) fresh.push(u.fileId);
        payload[f.key] = { fileId: u.fileId, fileName: u.fileName };
      }
    }
  } catch (e) {
    if (!cache) await cleanupDocs(fresh);
    throw e;
  }
  return { payload, fresh };
}

// quick checks in the browser; the server validates everything again
export function clientErrors(schema, answers) {
  const errs = {};
  (schema?.fields || []).forEach((f) => {
    const v = answers?.[f.key];
    const vd = f.validation || {};
    let empty;
    if (f.type === 'FILE') empty = !(v?.file || v?.fileName);
    else if (f.type === 'CHECKBOX') empty = (f.options || []).length ? !(v || []).length : v !== true;
    else empty = v === '' || v == null;

    if (empty) { if (f.required) errs[f.key] = `${f.label} is required.`; return; }
    if (f.type === 'FILE' && v?.file && fileProblem(v.file)) errs[f.key] = `${f.label}: ${fileProblem(v.file)}`;
    else if (f.type === 'FILE' && v?.file && vd.maxSizeMb && v.file.size > vd.maxSizeMb * 1024 * 1024) errs[f.key] = `${f.label}: the file must be ${vd.maxSizeMb} MB or smaller.`;
    if (f.type === 'FILE' && v?.file && vd.allowedExt) {
      const ext = v.file.name.split('.').pop().toLowerCase();
      if (!vd.allowedExt.split(',').map((x) => x.trim().toLowerCase()).includes(ext)) errs[f.key] = `${f.label}: only ${vd.allowedExt} files are allowed.`;
    }
  });
  return errs;
}

/* ------------------------------------------------------------------ editable form */

function Field({ f, value, onChange, error, disabled }) {
  const vd = f.validation || {};
  const cls = `form-control${error ? ' is-invalid' : ''}`;
  const opts = f.options || [];

  let input;
  switch (f.type) {
    case 'TEXTAREA':
      input = <textarea className={cls} rows={3} maxLength={vd.maxLength || undefined} placeholder={f.placeholder || ''} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'NUMBER':
      input = <input type="number" className={cls} min={vd.min ?? undefined} max={vd.max ?? undefined} step={vd.integerOnly ? 1 : 'any'} placeholder={f.placeholder || ''} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'DATE':
      input = <input type="date" className={cls} min={vd.minDate || undefined} max={vd.maxDate || undefined} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'DROPDOWN':
      input = (
        <select className={`form-select${error ? ' is-invalid' : ''}`} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">{f.placeholder || '— Select —'}</option>
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case 'RADIO':
      input = (
        <div className={error ? 'is-invalid' : ''}>
          {opts.map((o) => (
            <div className="form-check form-check-inline" key={o.value}>
              <input type="radio" className="form-check-input" id={`${f.key}-${o.value}`} name={f.key} disabled={disabled} checked={value === o.value} onChange={() => onChange(o.value)} />
              <label className="form-check-label" htmlFor={`${f.key}-${o.value}`}>{o.label}</label>
            </div>
          ))}
        </div>
      );
      break;
    case 'CHECKBOX':
      input = opts.length === 0 ? (
        <div className="form-check">
          <input type="checkbox" className={`form-check-input${error ? ' is-invalid' : ''}`} id={f.key} disabled={disabled} checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          <label className="form-check-label" htmlFor={f.key}>{f.placeholder || f.label}</label>
        </div>
      ) : (
        <div className={error ? 'is-invalid' : ''}>
          {opts.map((o) => (
            <div className="form-check form-check-inline" key={o.value}>
              <input type="checkbox" className="form-check-input" id={`${f.key}-${o.value}`} disabled={disabled} checked={(value || []).includes(o.value)}
                onChange={(e) => onChange(e.target.checked ? [...(value || []), o.value] : (value || []).filter((x) => x !== o.value))} />
              <label className="form-check-label" htmlFor={`${f.key}-${o.value}`}>{o.label}</label>
            </div>
          ))}
        </div>
      );
      break;
    case 'FILE':
      input = (
        <div>
          <input type="file" className={cls} disabled={disabled} accept={vd.allowedExt ? vd.allowedExt.split(',').map((x) => `.${x.trim()}`).join(',') : DOC_ACCEPT}
            onChange={(e) => {
              const picked = e.target.files?.[0] || null;
              const bad = fileProblem(picked);
              if (bad) { Swal.fire({ icon: 'warning', title: 'File not allowed', text: bad }); e.target.value = ''; return; }
              onChange({ file: picked, fileId: null, fileName: picked?.name || '' });
            }} />
          {!value?.file && value?.fileName && <div className="form-text">Current file: {value.fileName}. Choose another file to replace it.</div>}
        </div>
      );
      break;
    default:
      input = <input type="text" className={cls} maxLength={vd.maxLength || undefined} placeholder={f.placeholder || ''} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }

  const single = f.type === 'CHECKBOX' && opts.length === 0;
  return (
    <>
      {!single && <label className="form-label">{f.label}{f.required && <span className="text-danger"> *</span>}</label>}
      {single && f.required && <div className="form-label small mb-1"><span className="text-danger">Required</span></div>}
      {input}
      {error && <div className="text-danger small mt-1">{error}</div>}
      {f.helpText && !error && <div className="form-text">{f.helpText}</div>}
    </>
  );
}

export default function DynamicForm({ schema, answers, onChange, errors = {}, disabled = false }) {
  if (!schema?.fields?.length) return null;
  const wide = (f) => f.type === 'TEXTAREA' || f.type === 'RADIO' || f.type === 'CHECKBOX' || f.type === 'FILE';
  return (
    <div className="row g-3">
      {schema.fields.map((f) => (
        <div className={wide(f) ? 'col-12' : 'col-md-6'} key={f.key}>
          <Field f={f} value={answers?.[f.key]} error={errors[f.key]} disabled={disabled} onChange={(v) => onChange(f.key, v)} />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ read-only answers (request detail) */

export function AnswerView({ fields, answers, onOpenFile }) {
  const show = (f, v) => {
    if (v == null || v === '') return <span className="text-muted">—</span>;
    const label = (val) => (f.options || []).find((o) => o.value === val)?.label || val;
    switch (f.type) {
      case 'DATE': return fmtDate(v);
      case 'DROPDOWN': case 'RADIO': return label(v);
      case 'CHECKBOX': return Array.isArray(v) ? (v.length ? v.map(label).join(', ') : <span className="text-muted">—</span>) : v === true ? 'Yes' : 'No';
      case 'FILE': return v.fileId
        ? <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onOpenFile(v.fileId, v.fileName)}><i className="bi bi-paperclip" /> {v.fileName || 'Open'}</button>
        : (v.fileName || '—');
      default: return <span style={{ whiteSpace: 'pre-wrap' }}>{String(v)}</span>;
    }
  };
  return (
    <div className="row">
      {(fields || []).map((f) => (
        <div className="col-sm-6 mb-2" key={f.key}>
          <div className="text-muted small">{f.label}</div>
          <div>{show(f, answers?.[f.key])}</div>
        </div>
      ))}
    </div>
  );
}