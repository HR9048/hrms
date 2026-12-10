using System.Data;
using Dapper;
using HrmsBackend.Common;
using HrmsBackend.Data;
using HrmsBackend.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MySqlConnector;
using static HrmsBackend.Services.TransferCore;

namespace HrmsBackend.Controllers;

/// <summary>
/// Transfer dashboard for the SELECTED account:
///  - EMPLOYEE login:   my requests (raised by me / raised on my name / as exchange partner), transfer types that apply to me,
///                      transfer windows, and the posts that are free for my designation while a window is open.
///  - management login: statistics and charts for the places in its node data flow; the node filter can only narrow that data flow.
/// Access: View on the Transfer List or Apply-Transfer menu (database permissions). Everything is read-only.
/// </summary>
[ApiController]
[Route("api/transfers")]
[Authorize]
public class TransferDashboardController : TransferBase
{
    public TransferDashboardController(DbConnectionFactory db) : base(db) { }

    private static string S(object? o) => o == null || o is DBNull ? "" : Convert.ToString(o) ?? "";
    private static int I(object? o) => o == null || o is DBNull ? 0 : Convert.ToInt32(o);

    private static async Task<List<(string Key, int N)>> CountsAsync(IDbConnection c, string sql, object? p = null) =>
        (await c.QueryAsync(sql, p)).Select(x => { var d = (IDictionary<string, object>)x; return (S(d["k"]), I(d["n"])); }).ToList();

    // the places the filter may use: only what the data flow allows (the corporation / root node is not offered)
    [HttpGet("dashboard/nodes")]
    public Task<IActionResult> Nodes() => Run(async c =>
    {
        await RequireAnyMenuAsync(c, "can_view", "see the transfer dashboard", TrMenus.List, TrMenus.Apply);
        var me = await ActorAsync(c);
        if (me.IsEmployee) throw new TrException("The place filter is for management logins.", 403);
        return await DataScope.OrgLookupsAsync(c, me.Scope);
    });

    [HttpGet("dashboard")]
    public Task<IActionResult> Dashboard([FromQuery] int? nodeId) => Run(async c =>
    {
        await RequireAnyMenuAsync(c, "can_view", "see the transfer dashboard", TrMenus.List, TrMenus.Apply);
        var me = await ActorAsync(c);
        return me.IsEmployee ? await EmployeeBoardAsync(c, me) : await ManagementBoardAsync(c, me, nodeId);
    });

    // =====================================================================================================
    // EMPLOYEE
    // =====================================================================================================
    private async Task<object> EmployeeBoardAsync(MySqlConnection c, Actor me)
    {
        var policy = await c.QueryFirstOrDefaultAsync<PolicyRow>($"SELECT {PolicyCols} FROM tr_policy WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1");
        var map = await CurrentMappingAsync(c, me.Id);
        var info = await c.QueryFirstOrDefaultAsync(@"SELECT e.employee_code AS code, TRIM(CONCAT(e.first_name,' ',COALESCE(e.last_name,''))) AS name,
                e.designation_id AS designationId, d.name AS designation, e.department_id AS departmentId, dp.dep_name AS department
            FROM employee_master e LEFT JOIN designations d ON d.id = e.designation_id LEFT JOIN departments dp ON dp.id = e.department_id
            WHERE e.employee_id=@id", new { id = me.Id }) as IDictionary<string, object>;
        int? designationId = info == null || info["designationId"] is DBNull ? null : I(info["designationId"]);

        // ---- my requests ----
        var given = (await c.QueryAsync<long>("SELECT DISTINCT request_id FROM tr_request_log WHERE action='CONSENT_GIVEN' AND by_user=@me", new { me = me.Id })).ToHashSet();
        var requests = (await c.QueryAsync($@"SELECT r.id AS id, r.request_no AS requestNo, r.status AS status, r.type_key AS typeKey, COALESCE(ty.name, r.type_key) AS typeName,
                r.employee_id AS employeeId, r.employee2_id AS employee2Id, r.created_by AS createdBy, r.consent_status AS consentStatus,
                fn.node_name AS fromName, tn.node_name AS toName, r.requested_date AS requestedDate, r.created_at AS createdAt,
                r.current_step AS currentStep, st.name AS stepName, r.window_id AS windowId, r.sel_status AS selStatus, r.rank_no AS rankNo,
                TRIM(CONCAT(COALESCE(cb.first_name,''),' ',COALESCE(cb.last_name,''))) AS raisedByName
            FROM tr_request r
            LEFT JOIN tr_type ty ON ty.policy_id = r.policy_id AND ty.type_key = r.type_key
            LEFT JOIN master_organization_nodes fn ON fn.node_id = r.from_node_id
            LEFT JOIN master_organization_nodes tn ON tn.node_id = r.to_node_id
            LEFT JOIN tr_request_step st ON st.request_id = r.id AND st.step_order = r.current_step
            LEFT JOIN employee_master cb ON cb.employee_id = r.created_by
            WHERE {VisibleClause(me)} ORDER BY r.id DESC LIMIT 60")).ToDictList();

        foreach (var r in requests)
        {
            var emp = Convert.ToInt64(r["employeeId"]);
            var created = Convert.ToInt64(r["createdBy"]);
            var emp2 = r["employee2Id"] is DBNull or null ? 0L : Convert.ToInt64(r["employee2Id"]);
            r["relation"] = emp == me.Id ? (created == me.Id ? "MINE" : "ON_MY_NAME") : emp2 == me.Id ? "PARTNER" : "OTHER";
            var needsConsent = S(r["status"]) == "PENDING" && S(r["consentStatus"]) == "PENDING" && !given.Contains(Convert.ToInt64(r["id"]))
                && (emp2 == me.Id || (emp == me.Id && created != me.Id));
            r["needsMyConsent"] = needsConsent;
        }
        var openSet = new HashSet<string> { "PENDING", "RETURNED", "VERIFIED", "APPROVED", "ORDERED", "RELIEVED" };
        var hasOpen = requests.Any(r => openSet.Contains(S(r["status"])) && (S(r["relation"]) is "MINE" or "ON_MY_NAME" or "PARTNER"));

        // ---- transfer types that apply to an employee, with the route and a quick eligibility check ----
        var types = new List<object>();
        var typeNames = new Dictionary<string, string>();
        if (policy != null)
        {
            var all = (await c.QueryAsync<TypeRow>($"SELECT {TypeCols} FROM tr_type WHERE policy_id=@id AND is_enabled=1 ORDER BY sort_order, id", new { id = policy.Id })).ToList();
            foreach (var t in all) typeNames[t.TypeKey] = t.Name;
            var steps = (await c.QueryAsync("SELECT type_key AS k, step_order AS o, name AS n FROM tr_step WHERE policy_id=@id ORDER BY type_key, step_order", new { id = policy.Id }))
                .Select(x => (IDictionary<string, object>)x).GroupBy(x => S(x["k"])).ToDictionary(g => g.Key, g => g.Select(x => S(x["n"])).ToList());

            foreach (var t in all.Where(x => x.InitiatedBy is "EMPLOYEE" or "BOTH"))
            {
                bool? eligible = null;
                var reasons = new List<string>();
                var notes = new List<string>();
                if (map != null)
                {
                    try
                    {
                        var checks = await EvaluateAsync(c, policy.Id, me.Id, t.TypeKey, null, map.EffectiveFrom, null, 1);
                        reasons = checks.Where(x => x.State == "FAIL" && x.Strength == "BLOCK").Select(x => x.Message).ToList();
                        notes = checks.Where(x => x.State == "FAIL" && x.Strength != "BLOCK").Select(x => x.Message).ToList();
                        eligible = reasons.Count == 0;
                    }
                    catch { eligible = null; }
                }
                types.Add(new
                {
                    t.TypeKey, t.Name, t.ProcMode, NeedsConsent = t.NeedsConsent == 1, NeedsCategory = t.NeedsCategory == 1, t.VacancyCheck, t.DeptChange, t.DesigChange, t.SeniorityEffect,
                    HasForm = t.FormId != null, route = steps.GetValueOrDefault(t.TypeKey) ?? new List<string>(), eligible, reasons, notes
                });
            }
        }

        // ---- windows ----
        var now = DateTime.Now;
        var windows = new List<object>();
        var posts = new List<object>();
        if (policy != null)
        {
            var list = (await c.QueryAsync<WindowRow>($"SELECT {WindowCols} FROM tr_window WHERE policy_id=@id AND status IN ('PUBLISHED','RANKED','LIST_PUBLISHED') ORDER BY apply_from", new { id = policy.Id })).ToList();
            foreach (var w in list)
            {
                HashSet<int>? area = null;
                if (w.ScopeNodeId != null) area = (await DataScope.SubtreeAsync(c, w.ScopeNodeId.Value, new DataScopeInfo { Unrestricted = true })).ToHashSet();
                var appliesToMe = area == null || (map != null && area.Contains(map.NodeId));
                var state = w.Status == "PUBLISHED" ? (now < w.ApplyFrom ? "UPCOMING" : now <= w.ApplyTo ? "OPEN" : "CLOSED") : w.Status;
                var mine = requests.FirstOrDefault(r => r["windowId"] is not DBNull and not null && Convert.ToInt32(r["windowId"]) == w.Id && S(r["relation"]) != "OTHER");

                windows.Add(new
                {
                    w.Id, w.Name, w.TypeKey, TypeName = typeNames.GetValueOrDefault(w.TypeKey) ?? w.TypeKey, state, appliesToMe,
                    ApplyFrom = Dt(w.ApplyFrom), ApplyTo = Dt(w.ApplyTo), ObjectionFrom = Dt(w.ObjectionFrom), ObjectionTo = Dt(w.ObjectionTo), OrdersFrom = Dt(w.OrdersFrom),
                    EffectiveOn = w.EffectiveOn?.ToString("yyyy-MM-dd"), w.TotalSeats,
                    Area = w.ScopeNodeId == null ? null : await NodePathAsync(c, w.ScopeNodeId.Value),
                    myRequestId = mine == null ? (object?)null : mine["id"], mySelection = mine?["selStatus"], myRank = mine?["rankNo"]
                });

                // free posts for my designation while the window is open
                if (state == "OPEN" && appliesToMe && designationId != null)
                {
                    var nodeIds = (await c.QueryAsync<int>("SELECT node_id FROM tr_sanctioned WHERE designation_id=@d AND sanctioned > 0", new { d = designationId })).ToList();
                    var items = new List<object>();
                    foreach (var nid in nodeIds)
                    {
                        if ((area != null && !area.Contains(nid)) || (map != null && nid == map.NodeId)) continue;
                        var (sanc, work, inc) = await VacancyAsync(c, nid, designationId.Value, null);
                        if (sanc == null) continue;
                        var vacancy = sanc.Value - work - inc;
                        if (vacancy > 0) items.Add(new { nodeId = nid, place = await NodePathAsync(c, nid), sanctioned = sanc.Value, working = work, incoming = inc, vacancy });
                    }
                    posts.Add(new { windowId = w.Id, windowName = w.Name, items = items.OrderByDescending(x => ((dynamic)x).vacancy).Take(40).ToList() });
                }
            }
        }

        return new
        {
            mode = "EMPLOYEE",
            hasPolicy = policy != null,
            me = new
            {
                name = info == null ? "" : S(info["name"]), code = info == null ? "" : S(info["code"]),
                designation = info == null ? "" : S(info["designation"]), department = info == null ? "" : S(info["department"]),
                place = map == null ? null : await NodePathAsync(c, map.NodeId)
            },
            hasOpenRequest = hasOpen,
            requests, types, windows, posts,
            note = "Free posts are matched on your designation: sanctioned strength is kept per place and designation, not per department."
        };
    }

    // =====================================================================================================
    // MANAGEMENT
    // =====================================================================================================
    private async Task<object> ManagementBoardAsync(MySqlConnection c, Actor me, int? nodeId)
    {
        var policy = await c.QueryFirstOrDefaultAsync<PolicyRow>($"SELECT {PolicyCols} FROM tr_policy WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1");

        // the places this dashboard covers: the chosen node and below, always cut back to the user's data flow
        List<int>? nodes;
        if (nodeId != null) nodes = await DataScope.SubtreeAsync(c, nodeId.Value, me.Scope);
        else if (me.Scope.Unrestricted) nodes = null;           // everything
        else nodes = me.Scope.NodeIds.ToList();
        var all = nodes == null;
        if (!all && nodes!.Count == 0) throw new TrException("You do not have access to this place.", 403);

        var nodeIn = all ? "" : string.Join(",", nodes!);
        var reqNode = all ? "1=1" : $"(r.from_node_id IN ({nodeIn}) OR r.to_node_id IN ({nodeIn}))";
        var W = $"{VisibleClause(me)} AND {reqNode}";
        var sanNode = all ? "1=1" : $"s.node_id IN ({nodeIn})";
        var mapNode = all ? "1=1" : $"m.node_id IN ({nodeIn})";
        var toNode = all ? "1=1" : $"r.to_node_id IN ({nodeIn})";

        // ---- headline numbers ----
        var status = await CountsAsync(c, $"SELECT r.status AS k, COUNT(*) AS n FROM tr_request r WHERE {W} GROUP BY r.status");
        int Cnt(params string[] st) => status.Where(x => st.Contains(x.Key)).Sum(x => x.N);
        var thisYear = await c.ExecuteScalarAsync<int>($"SELECT COUNT(*) FROM tr_request r WHERE {W} AND YEAR(r.created_at)=YEAR(CURDATE())");
        var avgDays = await c.ExecuteScalarAsync<decimal?>($@"SELECT ROUND(AVG(TIMESTAMPDIFF(HOUR, r.created_at, x.last_acted)) / 24, 1) FROM tr_request r
            JOIN (SELECT request_id, MAX(acted_at) AS last_acted FROM tr_request_step WHERE decision='APPROVED' GROUP BY request_id) x ON x.request_id = r.id
            WHERE {W} AND r.status IN ('APPROVED','ORDERED','RELIEVED','COMPLETED')");

        var aging = await CountsAsync(c, $@"SELECT CASE WHEN d <= 2 THEN '0-2 days' WHEN d <= 5 THEN '3-5 days' WHEN d <= 10 THEN '6-10 days' ELSE 'Over 10 days' END AS k, COUNT(*) AS n
            FROM (SELECT TIMESTAMPDIFF(DAY, r.created_at, NOW()) AS d FROM tr_request r WHERE {W} AND r.status IN ('PENDING','RETURNED','VERIFIED')) t GROUP BY k");
        var agingOrder = new[] { "0-2 days", "3-5 days", "6-10 days", "Over 10 days" };

        var byStep = await CountsAsync(c, $@"SELECT s.name AS k, COUNT(*) AS n FROM tr_request r JOIN tr_request_step s ON s.request_id = r.id AND s.step_order = r.current_step
            WHERE {W} AND r.status='PENDING' GROUP BY s.name ORDER BY n DESC LIMIT 8");
        var byType = await CountsAsync(c, $@"SELECT COALESCE(ty.name, r.type_key) AS k, COUNT(*) AS n FROM tr_request r
            LEFT JOIN tr_type ty ON ty.policy_id = r.policy_id AND ty.type_key = r.type_key WHERE {W} GROUP BY k ORDER BY n DESC LIMIT 8");
        var byDesignation = await CountsAsync(c, $@"SELECT COALESCE(d.name, 'Not set') AS k, COUNT(*) AS n FROM tr_request r
            LEFT JOIN designations d ON d.id = r.from_designation_id WHERE {W} AND r.status <> 'WITHDRAWN' GROUP BY k ORDER BY n DESC LIMIT 8");
        var topTo = await CountsAsync(c, $@"SELECT nd.node_name AS k, COUNT(*) AS n FROM tr_request r JOIN master_organization_nodes nd ON nd.node_id = r.to_node_id
            WHERE {W} AND r.status NOT IN ('REJECTED','WITHDRAWN') GROUP BY nd.node_name ORDER BY n DESC LIMIT 6");
        var topFrom = await CountsAsync(c, $@"SELECT nd.node_name AS k, COUNT(*) AS n FROM tr_request r JOIN master_organization_nodes nd ON nd.node_id = r.from_node_id
            WHERE {W} AND r.status NOT IN ('REJECTED','WITHDRAWN') GROUP BY nd.node_name ORDER BY n DESC LIMIT 6");

        // ---- the last 12 months ----
        var since = "DATE_SUB(DATE_FORMAT(CURDATE(),'%Y-%m-01'), INTERVAL 11 MONTH)";
        var raised = (await CountsAsync(c, $"SELECT DATE_FORMAT(r.created_at,'%Y-%m') AS k, COUNT(*) AS n FROM tr_request r WHERE {W} AND r.created_at >= {since} GROUP BY k")).ToDictionary(x => x.Key, x => x.N);
        var completed = (await CountsAsync(c, $"SELECT DATE_FORMAT(COALESCE(r.join_date, r.created_at),'%Y-%m') AS k, COUNT(*) AS n FROM tr_request r WHERE {W} AND r.status='COMPLETED' AND COALESCE(r.join_date, r.created_at) >= {since} GROUP BY k")).ToDictionary(x => x.Key, x => x.N);
        var rejected = (await CountsAsync(c, $"SELECT DATE_FORMAT(r.created_at,'%Y-%m') AS k, COUNT(*) AS n FROM tr_request r WHERE {W} AND r.status='REJECTED' AND r.created_at >= {since} GROUP BY k")).ToDictionary(x => x.Key, x => x.N);
        var months = Enumerable.Range(0, 12).Select(i => DateTime.Today.AddDays(1 - DateTime.Today.Day).AddMonths(-11 + i).ToString("yyyy-MM")).ToList();

        // ---- documents, objections ----
        var docs = await CountsAsync(c, $@"SELECT d.verify_status AS k, COUNT(*) AS n FROM tr_request_doc d JOIN tr_request r ON r.id = d.request_id
            WHERE {W} AND r.status='PENDING' AND d.verify_status IN ('PENDING','REJECTED','VERIFIED') GROUP BY d.verify_status");
        var objections = await c.ExecuteScalarAsync<int>($"SELECT COUNT(*) FROM tr_objection o JOIN tr_request r ON r.id = o.request_id WHERE o.status='OPEN' AND {W}");

        // ---- posts: sanctioned, working, incoming ----
        var names = (await c.QueryAsync("SELECT id AS k, name AS v FROM designations")).ToDictionary(x => I(((IDictionary<string, object>)x)["k"]), x => S(((IDictionary<string, object>)x)["v"]));
        async Task<Dictionary<int, int>> ByDesig(string sql) =>
            (await c.QueryAsync(sql)).Select(x => (IDictionary<string, object>)x).Where(x => x["d"] is not DBNull).ToDictionary(x => I(x["d"]), x => I(x["n"]));
        var sanctioned = await ByDesig($"SELECT s.designation_id AS d, SUM(s.sanctioned) AS n FROM tr_sanctioned s WHERE {sanNode} GROUP BY s.designation_id");
        var working = await ByDesig($@"SELECT e.designation_id AS d, COUNT(*) AS n FROM employee_master e JOIN master_employee_organization_mapping m ON m.employee_id = e.employee_id AND m.is_current = 1
            WHERE e.status='ACTIVE' AND e.designation_id IS NOT NULL AND {mapNode} GROUP BY e.designation_id");
        var incoming = await ByDesig($@"SELECT COALESCE(r.to_designation_id, r.from_designation_id) AS d, COUNT(*) AS n FROM tr_request r
            WHERE r.status IN ({OpenSql}) AND {toNode} GROUP BY d");
        var vacancy = sanctioned.OrderByDescending(x => x.Value).Take(10).Select(x => new
        {
            designation = names.GetValueOrDefault(x.Key) ?? $"#{x.Key}", sanctioned = x.Value, working = working.GetValueOrDefault(x.Key), incoming = incoming.GetValueOrDefault(x.Key),
            vacancy = x.Value - working.GetValueOrDefault(x.Key) - incoming.GetValueOrDefault(x.Key)
        }).ToList();

        // ---- due for rotation (never stops the dashboard) ----
        int? due = null;
        if (policy != null)
        {
            try
            {
                var set = new HashSet<long>();
                foreach (var raw in await c.QueryAsync("SELECT designation_ids AS ids, max_years AS y FROM tr_rotation WHERE policy_id=@p AND is_enabled=1", new { p = policy.Id }))
                {
                    var rule = (IDictionary<string, object>)raw;
                    var cut = DateTime.Today.AddMonths(-(int)Math.Round(Convert.ToDouble(rule["y"]) * 12));
                    var desigs = Csv(S(rule["ids"])).Select(int.Parse).ToList();
                    var sql = $@"SELECT e.employee_id FROM employee_master e JOIN master_employee_organization_mapping m ON m.employee_id = e.employee_id AND m.is_current = 1
                        WHERE e.status='ACTIVE' AND {mapNode} AND m.effective_from <= @cut
                          AND NOT EXISTS (SELECT 1 FROM tr_request r WHERE (r.employee_id = e.employee_id OR r.employee2_id = e.employee_id) AND r.status IN ({OpenSql}))
                          {(desigs.Count > 0 ? "AND e.designation_id IN @desigs" : "")}";
                    foreach (var id in await c.QueryAsync<long>(sql, new { cut, desigs })) set.Add(id);
                }
                due = set.Count;
            }
            catch { due = null; }
        }

        // ---- what waits for this officer ----
        var inbox = await InboxIdsAsync(c, me);
        var awaiting = new List<Dictionary<string, object?>>();
        var awaitingTotal = 0;
        if (inbox.Count > 0)
        {
            var from = $@"FROM tr_request r JOIN employee_master e ON e.employee_id = r.employee_id
                LEFT JOIN tr_type ty ON ty.policy_id = r.policy_id AND ty.type_key = r.type_key
                LEFT JOIN master_organization_nodes fn ON fn.node_id = r.from_node_id LEFT JOIN master_organization_nodes tn ON tn.node_id = r.to_node_id
                LEFT JOIN tr_request_step st ON st.request_id = r.id AND st.step_order = r.current_step
                WHERE r.id IN @ids AND {reqNode}";
            awaitingTotal = await c.ExecuteScalarAsync<int>($"SELECT COUNT(*) {from}", new { ids = inbox });
            awaiting = (await c.QueryAsync($@"SELECT r.id AS id, r.request_no AS requestNo, r.status AS status, COALESCE(ty.name, r.type_key) AS typeName,
                    TRIM(CONCAT(e.first_name,' ',COALESCE(e.last_name,''))) AS employeeName, fn.node_name AS fromName, tn.node_name AS toName, r.created_at AS createdAt, st.name AS stepName
                {from} ORDER BY r.created_at LIMIT 8", new { ids = inbox })).ToDictList();
            foreach (var a in awaiting)
                a["myAction"] = S(a["status"]) switch
                {
                    "PENDING" => string.IsNullOrEmpty(S(a["stepName"])) ? "Review and decide" : $"Review: {S(a["stepName"])}",
                    "APPROVED" => "Issue the transfer order",
                    "ORDERED" => "Relieve the employee",
                    "RELIEVED" => "Record the joining",
                    _ => ""
                };
        }

        // ---- transfer windows and recent activity ----
        var windows = (await c.QueryAsync($@"SELECT w.id AS id, w.name AS name, w.status AS status, w.apply_from AS applyFrom, w.apply_to AS applyTo,
                (SELECT COUNT(*) FROM tr_request r WHERE r.window_id = w.id AND {W}) AS requests,
                (SELECT COUNT(*) FROM tr_request r WHERE r.window_id = w.id AND r.sel_status = 'SELECTED' AND {W}) AS selected,
                (SELECT COUNT(*) FROM tr_request r WHERE r.window_id = w.id AND r.sel_status = 'WAITLIST' AND {W}) AS waitlisted
            FROM tr_window w WHERE w.status IN ('PUBLISHED','RANKED','LIST_PUBLISHED') ORDER BY w.apply_from DESC LIMIT 6")).ToDictList();
        var recent = (await c.QueryAsync($@"SELECT l.action AS action, l.logged_at AS at, l.remarks AS remarks, r.id AS requestId, r.request_no AS requestNo,
                TRIM(CONCAT(COALESCE(u.first_name,''),' ',COALESCE(u.last_name,''))) AS byName
            FROM tr_request_log l JOIN tr_request r ON r.id = l.request_id LEFT JOIN employee_master u ON u.employee_id = l.by_user
            WHERE {W} ORDER BY l.id DESC LIMIT 8")).ToDictList();

        // ---- the branches directly below the chosen place: who sends and who receives ----
        var branches = new List<object>();
        var baseNode = nodeId ?? me.Scope.HomeNodeId;
        if (baseNode != null)
        {
            var kids = (await c.QueryAsync("SELECT node_id AS id, node_name AS name FROM master_organization_nodes WHERE parent_node_id=@b AND deleted_at IS NULL ORDER BY display_order, node_name", new { b = baseNode.Value })).ToList();
            foreach (var k in kids.Take(12))
            {
                var d = (IDictionary<string, object>)k;
                var sub = await DataScope.SubtreeAsync(c, I(d["id"]), me.Scope);
                if (sub.Count == 0) continue;
                var list = string.Join(",", sub);
                var outgoing = await c.ExecuteScalarAsync<int>($"SELECT COUNT(*) FROM tr_request r WHERE {VisibleClause(me)} AND r.status NOT IN ('REJECTED','WITHDRAWN') AND r.from_node_id IN ({list})");
                var inc = await c.ExecuteScalarAsync<int>($"SELECT COUNT(*) FROM tr_request r WHERE {VisibleClause(me)} AND r.status NOT IN ('REJECTED','WITHDRAWN') AND r.to_node_id IN ({list})");
                branches.Add(new { name = S(d["name"]), outgoing, incoming = inc });
            }
        }

        var pending = Cnt("PENDING");
        return new
        {
            mode = "MANAGEMENT",
            hasPolicy = policy != null,
            filter = new { nodeId, allPlaces = all, placeCount = all ? (int?)null : nodes!.Count, path = nodeId == null ? null : await NodePathAsync(c, nodeId.Value) },
            kpis = new
            {
                total = status.Sum(x => x.N), thisYear, inApproval = pending, returned = Cnt("RETURNED"), awaitingWindow = Cnt("VERIFIED"),
                approved = Cnt("APPROVED", "ORDERED", "RELIEVED"), completed = Cnt("COMPLETED"), rejected = Cnt("REJECTED"), withdrawn = Cnt("WITHDRAWN"),
                avgApprovalDays = avgDays, waitingForYou = awaitingTotal, overdue = aging.Where(x => x.Key is "6-10 days" or "Over 10 days").Sum(x => x.N),
                docsToReview = docs.Where(x => x.Key == "PENDING").Sum(x => x.N), docsRejected = docs.Where(x => x.Key == "REJECTED").Sum(x => x.N), openObjections = objections, dueForRotation = due
            },
            status = status.Select(x => new { status = x.Key, count = x.N }).ToList(),
            monthly = months.Select(m => new { month = m, raised = raised.GetValueOrDefault(m), completed = completed.GetValueOrDefault(m), rejected = rejected.GetValueOrDefault(m) }).ToList(),
            byType = byType.Select(x => new { name = x.Key, count = x.N }).ToList(),
            byStep = byStep.Select(x => new { name = x.Key, count = x.N }).ToList(),
            aging = agingOrder.Select(k => new { name = k, count = aging.FirstOrDefault(x => x.Key == k).N }).ToList(),
            byDesignation = byDesignation.Select(x => new { name = x.Key, count = x.N }).ToList(),
            topTo = topTo.Select(x => new { name = x.Key, count = x.N }).ToList(),
            topFrom = topFrom.Select(x => new { name = x.Key, count = x.N }).ToList(),
            branches, vacancy, awaiting, windows, recent
        };
    }
}