import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Swal from "sweetalert2";
import api from "../../api/axios";
import { errMsg, fmtDate, fmtDateTime, StatusBadge, CheckList } from "./TransferBits";
import { DOC_ACCEPT, DocPicker, Modal, T, cleanupDocs, nm, pathText, uploadDocs, uploadOne, who } from "./TransferUi";
import FilePreviewModal from "../../components/FilePreviewModal";
import { getTransferFileLink } from "../../api/transfers";
import DynamicForm, { AnswerView, clientErrors, emptyAnswers, uploadAnswerFiles } from "./TransferDynamicForm";

const ACTION_META = {
  decide: { label: "Decide", icon: "bi-check2-square", cls: "btn-primary" },
  consent: { label: "Respond to consent", icon: "bi-hand-thumbs-up", cls: "btn-info" },
  order: { label: "Issue order", icon: "bi-file-earmark-text", cls: "btn-warning" },
  relieve: { label: "Relieve", icon: "bi-box-arrow-right", cls: "btn-success" },
  join: { label: "Record joining", icon: "bi-box-arrow-in-right", cls: "btn-success" },
  resubmit: { label: "Resubmit", icon: "bi-arrow-repeat", cls: "btn-primary" },
  objection: { label: "Raise objection", icon: "bi-exclamation-triangle", cls: "btn-outline-danger" },
  withdraw: { label: "Withdraw", icon: "bi-x-circle", cls: "btn-outline-secondary" },
};
function Tick({ state, children }) {
  const cfg = { ok: ["bi-check-circle-fill", "text-success"], warn: ["bi-exclamation-triangle-fill", "text-warning"], bad: ["bi-x-circle-fill", "text-danger"], todo: ["bi-circle", "text-muted"] }[state];
  return <li className="mb-1"><i className={`bi ${cfg[0]} ${cfg[1]} me-2`} />{children}</li>;
}

const fileKind = (n) => {
  const e = (n?.split(".").pop() || "").toLowerCase();
  return ["jpg", "jpeg", "png", "gif", "webp"].includes(e) ? "image" : e === "pdf" ? "pdf" : "other";
};

function DocReview({ id, docs, onReview, onClose }) {
  const list = docs.filter((x) => x.verifyStatus !== "SUPERSEDED");
  const [i, setI] = useState(0);
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState("");
  const cur = list[Math.min(i, list.length - 1)];

  useEffect(() => {
    let alive = true;
    setUrl(null);
    setErr("");
    if (!cur?.fileId) return undefined;
    getTransferFileLink(id, cur.fileId, false).then((r) => alive && setUrl(r.url)).catch((e) => alive && setErr(errMsg(e)));
    return () => { alive = false; };
  }, [id, cur?.fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cur) return null;
  const [tone, label] = DOC_STATUS[cur.verifyStatus] || DOC_STATUS.PENDING;
  const kind = fileKind(cur.fileName);

  return (
    <Modal title="Review the documents" size="modal-xl" onClose={onClose}>
      <div className="row g-3">
        <div className="col-md-4">
          <div className="list-group">
            {list.map((x, k) => {
              const [t, l] = DOC_STATUS[x.verifyStatus] || DOC_STATUS.PENDING;
              return (
                <button key={x.id} type="button" className={`list-group-item list-group-item-action ${k === i ? "active" : ""}`} onClick={() => setI(k)}>
                  <div className="small fw-semibold">{x.label || x.fileName}</div>
                  <span className={`badge text-bg-${t}`}>{l}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="col-md-8">
          <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
            <div>
              <div className="fw-semibold">{cur.label || cur.fileName}</div>
              <span className={`badge text-bg-${tone}`}>{label}</span>
              {cur.verifyRemarks && <span className="small text-muted ms-2">{cur.verifyRemarks}</span>}
            </div>
            <div className="btn-group btn-group-sm">
              <button className="btn btn-outline-secondary" disabled={i === 0} onClick={() => setI(i - 1)}><i className="bi bi-chevron-left" /> Previous</button>
              <button className="btn btn-outline-secondary" disabled={i >= list.length - 1} onClick={() => setI(i + 1)}>Next <i className="bi bi-chevron-right" /></button>
            </div>
          </div>
          <div className="border rounded bg-light d-flex align-items-center justify-content-center" style={{ height: "58vh", overflow: "auto" }}>
            {err ? <div className="text-danger p-4">{err}</div>
              : !url ? <div className="spinner-border text-primary" />
              : kind === "image" ? <img src={url} alt={cur.fileName} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
              : kind === "pdf" ? <iframe src={url} title={cur.fileName} style={{ width: "100%", height: "100%", border: 0 }} />
              : <div className="text-muted p-4">Preview is not available for this file type.</div>}
          </div>
          <div className="d-flex gap-2 mt-3">
            <button className="btn btn-success" disabled={cur.verifyStatus === "VERIFIED"} onClick={() => onReview(cur, "VERIFIED")}><i className="bi bi-check2" /> Verify this document</button>
            <button className="btn btn-outline-danger" disabled={cur.verifyStatus === "REJECTED"} onClick={() => onReview(cur, "REJECTED")}><i className="bi bi-x" /> Reject this document</button>
            {i < list.length - 1 && <button className="btn btn-outline-primary ms-auto" onClick={() => setI(i + 1)}>Next document <i className="bi bi-arrow-right" /></button>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

const DOC_STATUS = {
  PENDING: ["secondary", "Not verified"],
  VERIFIED: ["success", "Verified"],
  REJECTED: ["danger", "Rejected"],
  SUPERSEDED: ["light text-muted border", "Replaced"],
};

const STAGES = ["Applied", "Approval", "Order", "Relieved", "Joined", "Posted"];

// where the request stands in the full journey, and what happens next
function journey(r, d) {
  const steps = d.steps || [];
  const cur = steps.find((x) => x.stepOrder === r.currentStep);
  const who = cur ? (cur.authority === "EMPLOYEE" ? "named officer" : [].concat(cur.roleCodes || []).join(", ")) : "";
  const stopped = r.status === "REJECTED" || r.status === "WITHDRAWN";
  let at = 1;
  if (r.status === "APPROVED") at = 2;
  else if (r.status === "ORDERED") at = 3;
  else if (r.status === "RELIEVED") at = 4;
  else if (r.status === "COMPLETED") at = r.postingApplied ? 6 : 5;
  if (stopped) at = r.order?.no ? 3 : 1;

  let next = "";
  switch (r.status) {
    case "PENDING":
      next = r.consentStatus === "PENDING"
        ? "Waiting for the consent of the employee / exchange partner. Approval starts after that."
        : cur ? `Waiting at step ${cur.stepOrder} of ${steps.length}: ${cur.name}${who ? ` (${who})` : ""}. The officer verifies the documents, then approves, returns for correction, or rejects.` : "In approval.";
      break;
    case "RETURNED": next = "Returned to the applicant. Correct the details, replace any rejected document and resubmit; approval restarts from the first step."; break;
    case "VERIFIED": next = "Application verified. It now waits for the window ranking, the published list, the objection period and the final decision."; break;
    case "APPROVED": next = "Approved. The competent authority issues the transfer order (number, date, copy)."; break;
    case "ORDERED": next = "Order issued. The present office relieves the employee and records the relieving date."; break;
    case "RELIEVED": next = "Employee relieved. The new office records the joining date; the new posting is applied after that."; break;
    case "COMPLETED": next = r.postingApplied ? "Completed. The employee's new posting has been applied." : "Joined. The new posting is applied automatically on its effective date."; break;
    case "REJECTED": next = "This request was rejected. See the remarks in the approval steps and the activity."; break;
    case "WITHDRAWN": next = "This request was withdrawn."; break;
    default: break;
  }
  return { at, stopped, next };
}

function Progress({ r, d }) {
  const { at, stopped, next } = journey(r, d);
  return (
    <div className="card shadow-sm mb-3">
      <div className="card-body py-3">
        <div className="d-flex align-items-start">
          {STAGES.map((label, i) => {
            const done = i < at;
            const here = i === at;
            const tone = stopped && here ? "danger" : done ? "success" : here ? "primary" : "secondary";
            return (
              <div key={label} className="d-flex align-items-start flex-fill" style={{ minWidth: 0 }}>
                <div className="text-center" style={{ width: 64 }}>
                  <div className={`rounded-circle d-inline-flex align-items-center justify-content-center text-white bg-${tone}`} style={{ width: 26, height: 26, fontSize: 12, opacity: !done && !here ? 0.35 : 1 }}>
                    {done ? <i className="bi bi-check-lg" /> : stopped && here ? <i className="bi bi-x-lg" /> : i + 1}
                  </div>
                  <div className={`small mt-1 ${here ? "fw-semibold" : "text-muted"}`}>{label}</div>
                </div>
                {i < STAGES.length - 1 && <div className={`flex-fill mt-3 border-top border-2 ${done ? "border-success" : ""}`} />}
              </div>
            );
          })}
        </div>
        {next && <div className="small mt-3"><b>What happens next:</b> {next}</div>}
      </div>
    </div>
  );
}

const ORDER = ["decide", "consent", "order", "relieve", "join", "resubmit", "objection", "withdraw"];

const Info = ({ label, children }) =>
  children ? (
    <div className="col-sm-6 col-lg-4 mb-2">
      <div className="text-muted small">{label}</div>
      <div>{children}</div>
    </div>
  ) : null;

export default function TransferDetail() {
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [act, setAct] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [preview, setPreview] = useState(null);   // { fileId, type, originalFileName } shown in the preview window

  const load = useCallback(async () => {
    try {
      const r = await api.get(`${T}/${id}`);
      setD(r.data);
      setErr("");
    } catch (e) {
      setErr(errMsg(e));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const openFile = async (fileId, download) => {
    const w = window.open("", "_blank");
    try {
      const r = await api.get(`${T}/${id}/files/${fileId}/link`, { params: { download: download ? 1 : 0 } });
      if (w) w.location.href = r.data.url;
      else window.location.href = r.data.url;
    } catch (e) {
      if (w) w.close();
      Swal.fire({ icon: "error", title: "Could not open file", text: errMsg(e) });
    }
  };

  if (err) return <div className="alert alert-danger m-3">{err}</div>;
  // the officer whose step is current reviews each document
  const reviewDoc = async (doc, status) => {
    let remarks = null;
    if (status === "REJECTED") {
      const x = await Swal.fire({
        title: "Reject this document",
        text: doc.label || doc.fileName,
        input: "textarea",
        inputLabel: "Why is it rejected? (not original, unreadable, wrong document …)",
        showCancelButton: true,
        confirmButtonText: "Reject document",
        confirmButtonColor: "#dc3545",
        inputValidator: (v) => (!v || v.trim().length < 3 ? "Write the reason" : null),
      });
      if (!x.isConfirmed) return;
      remarks = x.value.trim();
    }
    try {
      await api.post(`${T}/${id}/docs/${doc.id}/verify`, { status, remarks });
      await load();
    } catch (e) {
      Swal.fire({ icon: "error", title: "Could not update the document", text: errMsg(e) });
    }
  };

  const revalidate = async () => {
    try {
      const x = await api.post(`${T}/${id}/revalidate`);
      await Swal.fire({ icon: x.data.blocked ? "warning" : "success", title: x.data.message, timer: 2200, showConfirmButton: false });
      await load();
    } catch (e) {
      Swal.fire({ icon: "error", title: "Could not validate", text: errMsg(e) });
    }
  };

  if (!d) return <div className="p-4 text-center"><div className="spinner-border" /></div>;

  const r = d.request || {};
  const canReview = (d.actions || []).includes("decide");
  const docs = d.docs || [];
  const lastOrder = Math.max(0, ...(d.steps || []).map((x) => x.stepOrder));
  const isLastStep = r.currentStep >= lastOrder;
  const curStep = (d.steps || []).find((x) => x.stepOrder === r.currentStep);
  const liveDocs = docs.filter((x) => x.verifyStatus !== "SUPERSEDED");
  const docRejected = liveDocs.filter((x) => x.verifyStatus === "REJECTED").length;
  const docPending = liveDocs.filter((x) => x.verifyStatus === "PENDING").length;
  const ruleBlock = (d.checks || []).filter((x) => x.state === "FAIL" && x.strength === "BLOCK").length;
  const ruleRelax = (d.checks || []).filter((x) => x.state === "FAIL" && x.strength === "RELAX").length;
  const ruleWarn = (d.checks || []).filter((x) => x.state === "FAIL" && x.strength === "WARN").length;
  const stepVerb = { RECOMMEND: "Verify and recommend", NOC: "Give no-objection", APPROVE: isLastStep ? "Final approval" : "Approve" }[curStep?.action] || "Decide";
  const actions = ORDER.filter((a) => (d.actions || []).includes(a));
  const FileLink = ({ fileId, name, title }) =>
    fileId ? (
      <span className="btn-group btn-group-sm">
        <button className="btn btn-outline-primary" onClick={() => setPreview({ fileId, type: "secure", originalFileName: title || name || "Document" })}>
          <i className="bi bi-eye" /> {name || "View"}
        </button>
        <button className="btn btn-outline-secondary" onClick={() => openFile(fileId, true)}>
          <i className="bi bi-download" />
        </button>
      </span>
    ) : null;

  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <Link to="/transfers/list" className="text-decoration-none small">
            <i className="bi bi-arrow-left" /> Back to transfers
          </Link>
          <h4 className="mb-0 mt-1">
            {r.requestNo} <StatusBadge status={r.status} />
          </h4>
          <div className="text-muted">{r.typeName}</div>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          {actions.map((a) => (
            <button key={a} className={`btn btn-sm ${ACTION_META[a].cls}`} onClick={() => setAct(a)}>
              <i className={`bi ${ACTION_META[a].icon} me-1`} />
              {ACTION_META[a].label}
            </button>
          ))}
        </div>
      </div>

      <Progress r={r} d={d} />

      {canReview && curStep && (
        <div className="card shadow-sm mb-3 border-primary">
          <div className="card-header bg-primary-subtle d-flex justify-content-between align-items-center flex-wrap gap-2">
            <span className="fw-semibold"><i className="bi bi-clipboard-check me-1" />Your action — step {curStep.stepOrder} of {(d.steps || []).length}: {curStep.name}</span>
            <span className="badge text-bg-primary">{stepVerb}</span>
          </div>
          <div className="card-body">
            <ul className="list-unstyled small mb-3">
              <Tick state={docRejected > 0 ? "bad" : docPending > 0 ? "todo" : "ok"}>
                {liveDocs.length === 0 ? "No documents attached."
                  : docRejected > 0 ? `${docRejected} document(s) rejected — return the request for a replacement, or reject it.`
                  : docPending > 0 ? `${liveDocs.length - docPending} of ${liveDocs.length} documents verified — open each document below and verify or reject it.`
                  : `All ${liveDocs.length} documents verified.`}
              </Tick>
              <Tick state={ruleBlock > 0 ? "bad" : ruleRelax > 0 || ruleWarn > 0 ? "warn" : "ok"}>
                {ruleBlock > 0 ? `${ruleBlock} policy rule(s) block this request — return or reject it.`
                  : ruleRelax > 0 ? `${ruleRelax} rule(s) need relaxation (the reason is recorded at the final approval).${ruleWarn ? ` ${ruleWarn} warning(s).` : ""}`
                  : ruleWarn > 0 ? `${ruleWarn} rule warning(s) — read them in "Rule checks".`
                  : "All policy rules passed."}
              </Tick>
              <Tick state="ok">Consent: {r.consentStatus === "GIVEN" ? "given" : "not required"}.</Tick>
              <Tick state="todo">Read the request details, the requested From / To place and the form answers on this page.</Tick>
            </ul>
            <div className="d-flex gap-2 flex-wrap">
              <button className="btn btn-primary btn-sm" onClick={() => setAct("decide")}><i className="bi bi-check2-square me-1" />{stepVerb} / return / reject</button>
              <button className="btn btn-outline-secondary btn-sm" onClick={revalidate}><i className="bi bi-arrow-repeat me-1" />Re-run validation</button>
            </div>
            <div className="small text-muted mt-2">Approve moves the request to the next step{isLastStep ? " (this is the last step: it becomes Approved and the order can be issued)" : ""}. Return sends it back to the applicant for correction. Reject ends the process (a reason is required).</div>
          </div>
        </div>
      )}

      {["APPROVED", "ORDERED", "RELIEVED", "COMPLETED"].includes(r.status) && (
        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold">Finalize the transfer</div>
          <ul className="list-group list-group-flush">
            {[
              ["order", "Transfer order", !!r.order?.no, r.order?.no ? `Order ${r.order.no} dated ${fmtDate(r.order.date)}` : "The competent authority records the order number, date and copy.", "Issue order"],
              ["relieve", "Relieving", !!r.relieveDate, r.relieveDate ? `Relieved on ${fmtDate(r.relieveDate)}` : "The present office relieves the employee.", "Relieve"],
              ["join", "Joining", !!r.joinDate, r.joinDate ? `Joined on ${fmtDate(r.joinDate)}` : "The new office records the date the employee reported.", "Record joining"],
              ["posting", "New posting applied", !!r.postingApplied, r.postingApplied ? "The employee's place, department and designation are updated." : r.applyAt ? `Scheduled for ${fmtDate(r.applyAt)}.` : "Applied automatically once the joining is recorded.", null],
            ].map(([key, title, done, text, label], i, all) => {
              const current = !done && all.slice(0, i).every((x) => x[2]);
              return (
                <li key={key} className="list-group-item d-flex justify-content-between align-items-center gap-2">
                  <div>
                    <div className="fw-semibold small">
                      {done ? <i className="bi bi-check-circle-fill text-success me-1" /> : current ? <i className="bi bi-arrow-right-circle-fill text-primary me-1" /> : <i className="bi bi-circle text-muted me-1" />}
                      {title} {current && <span className="badge text-bg-primary ms-1">Next</span>}
                    </div>
                    <div className="small text-muted">{text}</div>
                  </div>
                  {label && (d.actions || []).includes(key) && <button className="btn btn-sm btn-warning" onClick={() => setAct(key)}>{label}</button>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {r.postingError && (
        <div className="alert alert-danger">Posting update failed: {r.postingError}</div>
      )}

      <div className="card shadow-sm mb-3">
        <div className="card-header fw-semibold">Request</div>
        <div className="card-body">
          <div className="row">
            <Info label="Employee">{who(r.employee)}</Info>
            <Info label="Exchange partner">{who(r.partner)}</Info>
            <Info label="Raised by">{who(r.createdBy)}</Info>
            <Info label="From">{pathText(r.fromPath)}</Info>
            <Info label="To">{pathText(r.toPath)}</Info>
            <Info label="Department">
              {r.department && (nm(r.department.from) || nm(r.department.to)) ? `${nm(r.department.from)} → ${nm(r.department.to) || "no change"}` : ""}
            </Info>
            <Info label="Designation">
              {r.designation && (nm(r.designation.from) || nm(r.designation.to)) ? `${nm(r.designation.from)} → ${nm(r.designation.to) || "no change"}` : ""}
            </Info>
            <Info label="Requested on">{fmtDateTime(r.requestedDate)}</Info>
            <Info label="Raised on">{fmtDateTime(r.createdAt)}</Info>
            <Info label="Consent">{r.consentStatus}</Info>
            <Info label="Window">{r.windowName}</Info>
            <Info label="Rank">{r.rankNo != null ? `#${r.rankNo}` : ""}</Info>
            <Info label="Selection">{r.selStatus}</Info>
            <Info label="Selection note">{r.selectionNote}</Info>
          </div>
          {r.reason && (
            <div className="mt-2">
              <div className="text-muted small">Reason</div>
              <div style={{ whiteSpace: "pre-wrap" }}>{r.reason}</div>
            </div>
          )}
        </div>
      </div>

      {(r.order?.no || r.relieveDate || r.joinDate || r.applyAt) && (
        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold">Order &amp; execution</div>
          <div className="card-body">
            <div className="row">
              <Info label="Order no">{r.order?.no}</Info>
              <Info label="Order date">{fmtDate(r.order?.date)}</Info>
              <Info label="Order copy">
                <FileLink fileId={r.order?.fileId} name={r.order?.fileName} />
              </Info>
              <Info label="Relieved on">{fmtDate(r.relieveDate)}</Info>
              <Info label="Joined on">{fmtDate(r.joinDate)}</Info>
              <Info label="Posting applied">{r.postingApplied ? `Yes${r.applyAt ? ` (${fmtDateTime(r.applyAt)})` : ""}` : r.applyAt ? `Scheduled ${fmtDateTime(r.applyAt)}` : ""}</Info>
            </div>
          </div>
        </div>
      )}

      <div className="row g-3">
        <div className="col-lg-7">
          <div className="card shadow-sm mb-3">
            <div className="card-header fw-semibold">Approval steps</div>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>#</th>
                    <th>Step</th>
                    <th>Authority</th>
                    <th>Decision</th>
                    <th>By / when</th>
                  </tr>
                </thead>
                <tbody>
                  {(d.steps || []).map((s) => (
                    <tr key={s.stepOrder}>
                      <td>{s.stepOrder}</td>
                      <td>
                        {s.name}
                        {s.action && <div className="small text-muted">{s.action}</div>}
                      </td>
                      <td className="small">
                        {[s.authority, Array.isArray(s.roleCodes) ? s.roleCodes.join(", ") : s.roleCodes, s.anchor].filter(Boolean).join(" · ")}
                        {s.scopeMode && <div className="text-muted" style={{ fontSize: 11 }}>{{ SELF: "Only the node itself", HIGHER: "Only higher (parent) nodes", ANY: "Any node with the role", SELF_OR_HIGHER: "The node and its higher nodes" }[s.scopeMode]}</div>}
                      </td>
                      <td>
                        {s.decision ? (
                          <span className={`badge bg-${s.decision === "APPROVE" ? "success" : s.decision === "REJECT" ? "danger" : "warning text-dark"}`}>
                            {s.decision}
                          </span>
                        ) : (
                          <span className="badge bg-light text-muted border">Pending</span>
                        )}
                        {s.remarks && <div className="small text-muted">{s.remarks}</div>}
                      </td>
                      <td className="small">
                        {s.actedByName}
                        {s.actedAt && <div className="text-muted">{fmtDateTime(s.actedAt)}</div>}
                      </td>
                    </tr>
                  ))}
                  {(d.steps || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center text-muted">
                        No steps.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {(d.consent || []).length > 0 && (
            <div className="card shadow-sm mb-3">
              <div className="card-header fw-semibold">Consent</div>
              <ul className="list-group list-group-flush">
                {d.consent.map((c) => (
                  <li key={c.id} className="list-group-item d-flex justify-content-between">
                    <span>{who(c.person)}</span>
                    {c.given === true ? (
                      <span className="badge bg-success">Accepted</span>
                    ) : c.given === false ? (
                      <span className="badge bg-danger">Declined</span>
                    ) : (
                      <span className="badge bg-secondary">Awaiting</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card shadow-sm mb-3">
            <div className="card-header fw-semibold">Activity</div>
            <ul className="list-group list-group-flush small">
              {(d.log || []).map((l, i) => (
                <li key={l.id ?? i} className="list-group-item">
                  <b>{l.action ?? l.event}</b>
                  {(l.byName ?? l.by ?? l.actorName) && <> · {who(l.byName ?? l.by ?? l.actorName)}</>}
                  <span className="text-muted"> · {fmtDateTime(l.at ?? l.createdAt)}</span>
                  {(l.remarks ?? l.note) && <div className="text-muted">{l.remarks ?? l.note}</div>}
                </li>
              ))}
              {(d.log || []).length === 0 && <li className="list-group-item text-muted">No activity yet.</li>}
            </ul>
          </div>
        </div>

        <div className="col-lg-5">
          <div className="card shadow-sm mb-3">
            <div className="card-header fw-semibold">Rule checks</div>
            <div className="card-body">
              <CheckList checks={d.checks || []} />
            </div>
          </div>

          {d.form && (
            <div className="card shadow-sm mb-3">
              <div className="card-header fw-semibold">{d.form.name}</div>
              <div className="card-body">
                <AnswerView fields={d.form.fields} answers={d.form.answers} onOpenFile={(fid, name) => setPreview({ fileId: fid, type: "secure", originalFileName: name || "Attachment" })} />
              </div>
            </div>
          )}

          <div className="card shadow-sm mb-3">
            <div className="card-header fw-semibold d-flex justify-content-between">
              <span>Documents {canReview && docs.some((x) => x.verifyStatus !== "SUPERSEDED") && <button className="btn btn-sm btn-primary ms-2" onClick={() => setReviewing(true)}><i className="bi bi-eye" /> Review documents</button>}</span>
              {docs.length > 0 && (
                <small className="text-muted fw-normal">
                  {docs.filter((x) => x.verifyStatus === "VERIFIED").length} verified · {docs.filter((x) => x.verifyStatus === "PENDING").length} pending · {docs.filter((x) => x.verifyStatus === "REJECTED").length} rejected
                </small>
              )}
            </div>
            <ul className="list-group list-group-flush">
              {docs.map((x, i) => {
                const [tone, label] = DOC_STATUS[x.verifyStatus] || DOC_STATUS.PENDING;
                return (
                  <li key={x.id ?? i} className={`list-group-item ${x.verifyStatus === "SUPERSEDED" ? "opacity-50" : ""}`}>
                    <div className="d-flex justify-content-between align-items-start gap-2">
                      <div style={{ minWidth: 0 }}>
                        <div className="fw-semibold small">{x.label || x.fileName}</div>
                        <div className="text-muted text-truncate" style={{ fontSize: 11 }}>{x.fileName}</div>
                        <span className={`badge text-bg-${tone} mt-1`}>{label}</span>
                        {x.verifyRemarks && <div className="small text-muted mt-1">{x.verifyRemarks}</div>}
                        {x.verifiedByName && <div className="text-muted" style={{ fontSize: 11 }}>{x.verifiedByName} · {fmtDateTime(x.verifiedAt)}</div>}
                      </div>
                      <div className="text-end flex-shrink-0">
                        <FileLink fileId={x.fileId} name="View" title={x.fileName} />
                        {canReview && x.verifyStatus !== "SUPERSEDED" && (
                          <div className="btn-group btn-group-sm d-flex mt-1">
                            <button className="btn btn-outline-success" disabled={x.verifyStatus === "VERIFIED"} onClick={() => reviewDoc(x, "VERIFIED")}><i className="bi bi-check2" /> Verify</button>
                            <button className="btn btn-outline-danger" disabled={x.verifyStatus === "REJECTED"} onClick={() => reviewDoc(x, "REJECTED")}><i className="bi bi-x" /> Reject</button>
                            {x.verifyStatus !== "PENDING" && <button className="btn btn-outline-secondary" title="Back to pending" onClick={() => reviewDoc(x, "PENDING")}><i className="bi bi-arrow-counterclockwise" /></button>}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
              {docs.length === 0 && <li className="list-group-item text-muted">No documents.</li>}
            </ul>
            {canReview && docs.length > 0 && <div className="card-footer small text-muted">Open each document, then verify or reject it. A request cannot be approved while a document is rejected, and every document must be verified before the final approval.</div>}
          </div>

          {(d.objections || []).length > 0 && (
            <div className="card shadow-sm mb-3 border-danger">
              <div className="card-header fw-semibold text-danger">Objections</div>
              <ul className="list-group list-group-flush small">
                {d.objections.map((o, i) => (
                  <li key={o.id ?? i} className="list-group-item">
                    {o.text}
                    <div className="text-muted">
                      {who(o.byName ?? o.by ?? o.createdByName)} · {fmtDateTime(o.at ?? o.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {reviewing && <DocReview id={id} docs={docs} onReview={reviewDoc} onClose={() => setReviewing(false)} />}

      {preview && (
        <FilePreviewModal file={preview} onClose={() => setPreview(null)} getLink={(fid, download) => getTransferFileLink(id, fid, download)} />
      )}

      {act && (
        <ActionModal
          action={act}
          id={id}
          needsRelaxationReason={d.needsRelaxationReason}
          form={d.form}
          docs={docs}
          isLastStep={isLastStep}
          onClose={() => setAct(null)}
          onDone={() => {
            setAct(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function ActionModal({ action, id, needsRelaxationReason, form, docs: reqDocs = [], isLastStep, onClose, onDone }) {
  const [f, setF] = useState({
    decision: "APPROVE",
    remarks: "",
    relaxationReason: "",
    accept: true,
    reason: "",
    orderNo: "",
    orderDate: "",
    date: "",
    text: "",
    why: "",
    verified: false,
  });
  const [docs, setDocs] = useState([]);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState(() => emptyAnswers(form, form?.answers));
  const [formErrors, setFormErrors] = useState({});
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const meta = ACTION_META[action];

  const validate = () => {
    if (action === "decide") {
      if (f.decision !== "APPROVE" && !f.why) return "Choose the reason";
      if (f.decision !== "APPROVE" && f.why === "Other" && !f.remarks.trim()) return "Write the reason in the remarks";
      if (f.decision === "APPROVE" && !f.verified) return "Tick the confirmation that you have verified the application and its documents";
      if (f.decision === "APPROVE" && needsRelaxationReason && !f.relaxationReason.trim()) return "Relaxation reason is required";
    }
    if (action === "resubmit" && !f.reason.trim()) return "Reason is required";
    if (action === "resubmit" && form) {
      const ce = clientErrors(form, answers);
      if (Object.keys(ce).length) { setFormErrors(ce); return "Complete the highlighted form fields"; }
    }
    if (action === "order" && (!f.orderNo.trim() || !f.orderDate)) return "Order number and date are required";
    if ((action === "relieve" || action === "join") && !f.date) return "Date is required";
    if (action === "objection" && !f.text.trim()) return "Objection text is required";
    return "";
  };

  const go = async () => {
    const m = validate();
    if (m) return Swal.fire({ icon: "warning", title: m });
    if (action === "withdraw") {
      const c = await Swal.fire({ icon: "question", title: "Withdraw this request?", showCancelButton: true, confirmButtonText: "Withdraw" });
      if (!c.isConfirmed) return;
    }
    setBusy(true);
    let fresh = [];
    try {
      let payload = {};
      if (action === "decide") payload = { decision: f.decision, remarks: f.decision === "APPROVE" ? f.remarks.trim() : [f.why, f.remarks.trim()].filter(Boolean).join(": "), relaxationReason: f.relaxationReason.trim() || null, verified: f.verified };
      else if (action === "consent") payload = { accept: f.accept, remarks: f.remarks.trim() };
      else if (action === "resubmit") {
        const up = await uploadDocs(docs);
        fresh = up.fresh;
        let answerPayload;
        if (form) {
          const ua = await uploadAnswerFiles(form, answers);
          fresh = [...fresh, ...ua.fresh];
          answerPayload = ua.payload;
        }
        payload = { reason: f.reason.trim(), documents: up.docs, answers: answerPayload };
      } else if (action === "order") {
        let fileId = null;
        let fileName = null;
        if (file) {
          const u = await uploadOne(file);
          fileId = u.fileId;
          fileName = u.fileName;
          fresh = [fileId];
        }
        payload = { orderNo: f.orderNo.trim(), orderDate: f.orderDate, fileId, fileName };
      } else if (action === "relieve" || action === "join") payload = { date: f.date };
      else if (action === "objection") payload = { text: f.text.trim() };

      await api.post(`${T}/${id}/${action}`, payload);
      Swal.fire({ icon: "success", title: "Done", timer: 1200, showConfirmButton: false });
      onDone();
    } catch (e) {
      await cleanupDocs(fresh);
      const fe = e?.response?.data?.checks?.formErrors;
      if (fe) setFormErrors(Object.fromEntries(fe.map((x) => [x.key, x.message])));
      Swal.fire({ icon: "error", title: "Action failed", text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={action === "decide" ? { APPROVE: "Approve this application", RETURN: "Return for correction", REJECT: "Reject this application" }[f.decision] : meta.label}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className={`btn ${action === "decide" ? { APPROVE: "btn-success", RETURN: "btn-warning", REJECT: "btn-danger" }[f.decision] : meta.cls}`} disabled={busy} onClick={go}>
            {busy && <span className="spinner-border spinner-border-sm me-1" />}
            {action === "decide" ? { APPROVE: "Approve", RETURN: "Return for correction", REJECT: "Reject application" }[f.decision] : meta.label}
          </button>
        </>
      }
    >
      {action === "decide" && (
        <>
          {f.decision === "APPROVE" && reqDocs.some((x) => x.verifyStatus === "REJECTED") && (
            <div className="alert alert-danger py-2 small">A document is marked <b>rejected</b>. You cannot approve now: return or reject the request, or change that document's status.</div>
          )}
          {f.decision === "APPROVE" && isLastStep && reqDocs.some((x) => x.verifyStatus === "PENDING") && (
            <div className="alert alert-warning py-2 small">{reqDocs.filter((x) => x.verifyStatus === "PENDING").length} document(s) are not verified yet. Every document must be verified before the final approval.</div>
          )}
          <div className="row g-2 mb-3">
            {[
              ["APPROVE", "Approve", "bi-check-circle-fill", "success", "Move the application forward"],
              ["RETURN", "Return", "bi-arrow-counterclockwise", "warning", "Send back to the applicant to correct"],
              ["REJECT", "Reject", "bi-x-circle-fill", "danger", "End the process"],
            ].map(([k, label, icon, tone, hint]) => {
              const on = f.decision === k;
              return (
                <div className="col-4" key={k}>
                  <button
                    type="button"
                    aria-pressed={on}
                    className={`w-100 h-100 text-start p-2 rounded border border-2 ${on ? `border-${tone} bg-${tone} shadow ${tone === "warning" ? "text-dark" : "text-white"}` : "border-secondary-subtle bg-body text-body"}`}
                    onClick={() => set({ decision: k, why: "" })}
                  >
                    <div className="fw-semibold"><i className={`bi ${icon} me-1`} />{label}{on && <i className="bi bi-check-lg float-end" />}</div>
                    <div className="small" style={{ opacity: on ? 0.95 : 0.7 }}>{hint}</div>
                  </button>
                </div>
              );
            })}
          </div>
          {f.decision === "APPROVE" && reqDocs.some((x) => x.verifyStatus === "REJECTED") && (
            <div className="alert alert-danger py-2 small">A document is marked <b>rejected</b>. You cannot approve now: return or reject the request, or change that document's status.</div>
          )}
          {f.decision === "APPROVE" && isLastStep && reqDocs.some((x) => x.verifyStatus === "PENDING") && (
            <div className="alert alert-warning py-2 small">{reqDocs.filter((x) => x.verifyStatus === "PENDING").length} document(s) are not verified yet. Every document must be verified before the final approval.</div>
          )}
          <div className="btn-group w-100 mb-3">
            {["APPROVE", "RETURN", "REJECT"].map((x) => (
              <button
                key={x}
                type="button"
                className={`btn ${f.decision === x ? (x === "APPROVE" ? "btn-success" : x === "REJECT" ? "btn-danger" : "btn-warning") : "btn-outline-secondary"}`}
                onClick={() => set({ decision: x, why: "" })}
              >
                {x === "RETURN" ? "Return" : x === "APPROVE" ? "Approve" : "Reject"}
              </button>
            ))}
          </div>
          {f.decision === "APPROVE" && needsRelaxationReason && (
            <div className="mb-3">
              <label className="form-label">Relaxation reason</label>
              <textarea className="form-control" rows={2} value={f.relaxationReason} onChange={(e) => set({ relaxationReason: e.target.value })} />
              <div className="form-text">Some rules are being relaxed; record why.</div>
            </div>
          )}
          {f.decision === "APPROVE" && (
            <div className="form-check mb-3">
              <input id="verified" type="checkbox" className="form-check-input" checked={f.verified} onChange={(e) => set({ verified: e.target.checked })} />
              <label htmlFor="verified" className="form-check-label small">I have verified the application details and the documents, and I confirm they are correct and original.</label>
            </div>
          )}
          {f.decision !== "APPROVE" && (
            <div className="mb-3">
              <label className="form-label">Reason</label>
              <select className="form-select" value={f.why} onChange={(e) => set({ why: e.target.value })}>
                <option value="">— Select —</option>
                {(f.decision === "REJECT"
                  ? ["Document is not original / forged", "Information is wrong or does not match the records", "Does not satisfy the corporation rules", "Other"]
                  : ["Document missing or unreadable", "Information needs correction", "Other"]).map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </div>
          )}
          <label className="form-label">{f.decision !== "APPROVE" ? "Details" : "Remarks (optional)"}</label>
          <textarea className="form-control" rows={3} value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} />
        </>
      )}

      {action === "consent" && (
        <>
          <div className="btn-group w-100 mb-3">
            <button type="button" className={`btn ${f.accept ? "btn-success" : "btn-outline-secondary"}`} onClick={() => set({ accept: true })}>
              Accept
            </button>
            <button type="button" className={`btn ${!f.accept ? "btn-danger" : "btn-outline-secondary"}`} onClick={() => set({ accept: false })}>
              Decline
            </button>
          </div>
          <label className="form-label">Remarks</label>
          <textarea className="form-control" rows={3} value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} />
        </>
      )}

      {action === "withdraw" && <p className="mb-0">The request will be withdrawn and will no longer be processed.</p>}

      {action === "resubmit" && (
        <>
          {reqDocs.some((x) => x.verifyStatus === "REJECTED") && (
            <div className="alert alert-danger py-2 small">
              <b>Rejected documents — attach a replacement:</b>
              <ul className="mb-0 ps-3">
                {reqDocs.filter((x) => x.verifyStatus === "REJECTED").map((x) => <li key={x.id}>{x.label || x.fileName}: {x.verifyRemarks}</li>)}
              </ul>
            </div>
          )}
          <label className="form-label">Reason / changes made</label>
          <textarea className="form-control mb-3" rows={3} value={f.reason} onChange={(e) => set({ reason: e.target.value })} />
          <label className="form-label">Documents</label>
          <DocPicker docs={docs} setDocs={setDocs} />
          {form && (
            <div className="mt-3">
              <label className="form-label fw-semibold">{form.name}</label>
              <DynamicForm schema={form} answers={answers} errors={formErrors}
                onChange={(k, v) => { setAnswers((a) => ({ ...a, [k]: v })); setFormErrors((x) => ({ ...x, [k]: undefined })); }} />
            </div>
          )}
        </>
      )}

      {action === "order" && (
        <>
          <div className="mb-3">
            <label className="form-label">Order number</label>
            <input className="form-control" value={f.orderNo} onChange={(e) => set({ orderNo: e.target.value })} />
          </div>
          <div className="mb-3">
            <label className="form-label">Order date</label>
            <input type="date" className="form-control" value={f.orderDate} onChange={(e) => set({ orderDate: e.target.value })} />
          </div>
          <label className="form-label">Order copy (optional)</label>
          <input type="file" className="form-control" accept={DOC_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </>
      )}

      {(action === "relieve" || action === "join") && (
        <>
          <label className="form-label">{action === "relieve" ? "Relieving date" : "Joining date"}</label>
          <input type="date" className="form-control" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </>
      )}

      {action === "objection" && (
        <>
          <label className="form-label">Objection</label>
          <textarea className="form-control" rows={4} value={f.text} onChange={(e) => set({ text: e.target.value })} />
        </>
      )}
    </Modal>
  );
}