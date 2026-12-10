using System.Data;
using Dapper;
using HrmsBackend.Common;
using HrmsBackend.Data;
using HrmsBackend.Services;
using Microsoft.AspNetCore.Mvc;
using MySqlConnector;

namespace HrmsBackend.Controllers;

/// <summary>Identifies a menu row of the Transfer module. Either value may be used to find it (no new menu rows are needed).</summary>
public readonly record struct TrMenu(string Key, string Route);

/// <summary>The existing menu rows (menus.menu_key / menus.route_path) that carry the Transfer module's permissions.</summary>
public static class TrMenus
{
    public static readonly TrMenu Policy   = new("transfer_policy",    "/admin/transfer-policy"); // policies, types, categories, rules, steps, rotation rules, field mapping, forms
    public static readonly TrMenu Windows  = new("transfer_windows",   "/transfers/windows");
    public static readonly TrMenu Vacancy  = new("transfer_vacency",   "/transfers/vacancy");
    public static readonly TrMenu Apply    = new("Apply-Transfer",     "/transfers/new");         // View = apply for yourself, Add = raise for other employees
    public static readonly TrMenu List     = new("transfers-list",     "/transfers/list");        // View = see requests, Edit = act on them (decide, order, relieve, join)
    public static readonly TrMenu Rotation = new("transfers-rotation", "/transfers/rotation");
}

public abstract class TransferBase : ControllerBase
{
    protected readonly DbConnectionFactory Db;
    protected TransferBase(DbConnectionFactory db) { Db = db; }

    protected async Task<IActionResult> Run(Func<MySqlConnection, Task<object?>> action)
    {
        try
        {
            await using var conn = Db.CreateConnection();
            await conn.OpenAsync();
            var result = await action(conn);
            return result is IActionResult ar ? ar : Ok(result);
        }
        catch (TrException ex) { return StatusCode(ex.Status, new { message = ex.Message, checks = ex.Checks }); }
        catch (MySqlException ex) when (ex.Number == 1062) { return Conflict(new { message = "A record with the same unique value already exists." }); }
        catch (Exception ex) { Console.Error.WriteLine(ex); return StatusCode(500, new { message = "Server error." }); }
    }

    protected long MyId() => Convert.ToInt64(this.GetAuthUser()!.EmployeeId);
    protected int MyRoleId() => this.GetAuthUser()!.RoleId;
    protected string? MyRole() => User.FindFirst("roleCode")?.Value;   // used only for workflow assignment (approval steps), never for access

    // The SELECTED account (the token is re-issued when the user switches role in the navbar): its role id drives the
    // permissions, its role code classifies the login as employee or management.
    protected async Task<Actor> ActorAsync(IDbConnection c)
    {
        var roleId = MyRoleId();
        return new Actor
        {
            Id = MyId(),
            Role = MyRole(),
            RoleId = roleId,
            IsEmployee = string.Equals(MyRole(), TransferCore.EmployeeRoleCode, StringComparison.OrdinalIgnoreCase),
            ActsAsAnyRole = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_workflow_any_role WHERE role_id=@roleId", new { roleId }) > 0,
            Scope = await DataScope.ForUserAsync(c, User, MyId())
        };
    }

    // management mode = a non-employee login that holds Add on the Apply-Transfer menu
    protected async Task<bool> CanRaiseOthersAsync(IDbConnection c, Actor me) => !me.IsEmployee && await MenuPermAsync(c, TrMenus.Apply, "can_add");

    // ---- database-driven permissions (menus + role_menu_permissions); there is no role-name shortcut ----

    protected Task<MenuGrant?> GrantAsync(IDbConnection c, TrMenu menu) => MenuPermission.GetAsync(c, MyRoleId(), menu.Key, menu.Route);

    protected async Task<bool> MenuPermAsync(IDbConnection c, TrMenu menu, string perm) =>
        MenuPermission.Allowed(await GrantAsync(c, menu), perm);

    protected async Task RequireMenuAsync(IDbConnection c, TrMenu menu, string perm, string what)
    {
        if (!await MenuPermAsync(c, menu, perm)) throw new TrException($"You do not have permission to {what}.", 403);
    }

    // passes when the role holds the permission on at least one of the menus
    protected async Task RequireAnyMenuAsync(IDbConnection c, string perm, string what, params TrMenu[] menus)
    {
        foreach (var m in menus) if (await MenuPermAsync(c, m, perm)) return;
        throw new TrException($"You do not have permission to {what}.", 403);
    }
}