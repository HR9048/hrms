using System.Data;
using Dapper;

namespace HrmsBackend.Common;

/// <summary>One role's rights on one menu row (menus + role_menu_permissions).</summary>
public sealed class MenuGrant
{
    public int MenuId { get; init; }
    public string? RoutePath { get; init; }
    public string? MenuKey { get; init; }
    public bool CanView { get; init; }
    public bool CanAdd { get; init; }
    public bool CanEdit { get; init; }
    public bool CanDelete { get; init; }

    public bool Allows(string field) => field switch
    {
        "can_view" => CanView,
        "can_add" => CanAdd,
        "can_edit" => CanEdit,
        "can_delete" => CanDelete,
        _ => false
    };
}

/// <summary>
/// Generalised version of the GetPermission / Allowed pair used by DesignationsController:
/// the menu is no longer hard-coded; pass the menu_key and/or the route_path of the module's menu row.
/// No role name is ever consulted - only role_menu_permissions.
/// </summary>
public static class MenuPermission
{
    public static async Task<MenuGrant?> GetAsync(IDbConnection conn, int roleId, string? menuKey = null, string? routePath = null)
    {
        if (string.IsNullOrWhiteSpace(menuKey) && string.IsNullOrWhiteSpace(routePath)) return null;

        const string sql = @"
            SELECT
                m.id AS menu_id,
                m.route_path,
                m.menu_key,
                COALESCE(rmp.can_view, 0)   AS can_view,
                COALESCE(rmp.can_add, 0)    AS can_add,
                COALESCE(rmp.can_edit, 0)   AS can_edit,
                COALESCE(rmp.can_delete, 0) AS can_delete
            FROM menus m
            LEFT JOIN role_menu_permissions rmp
                ON rmp.menu_id = m.id
               AND rmp.role_id = @roleId
            WHERE m.is_active = 1
              AND ( (@menuKey IS NOT NULL AND m.menu_key = @menuKey)
                 OR (@route IS NOT NULL AND LOWER(m.route_path) = @route) )
            ORDER BY (m.menu_key = @menuKey) DESC
            LIMIT 1";

        var row = await conn.QueryFirstOrDefaultAsync(sql, new
        {
            roleId,
            menuKey = string.IsNullOrWhiteSpace(menuKey) ? null : menuKey,
            route = string.IsNullOrWhiteSpace(routePath) ? null : routePath.ToLowerInvariant()
        }) as IDictionary<string, object>;
        if (row == null) return null;

        return new MenuGrant
        {
            MenuId = Convert.ToInt32(row["menu_id"]),
            RoutePath = row["route_path"] is DBNull ? null : Convert.ToString(row["route_path"]),
            MenuKey = row["menu_key"] is DBNull ? null : Convert.ToString(row["menu_key"]),
            CanView = Flag(row["can_view"]),
            CanAdd = Flag(row["can_add"]),
            CanEdit = Flag(row["can_edit"]),
            CanDelete = Flag(row["can_delete"])
        };
    }

    public static bool Allowed(MenuGrant? grant, string field) => grant != null && grant.Allows(field);

    private static bool Flag(object? v) => v is bool b ? b : v != null && v is not DBNull && Convert.ToInt32(v) == 1;
}