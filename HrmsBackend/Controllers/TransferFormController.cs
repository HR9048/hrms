using System.Data;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dapper;
using HrmsBackend.Common;
using HrmsBackend.Data;
using HrmsBackend.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HrmsBackend.Controllers;

/// <summary>
/// Reusable field library + forms for transfer requests.
/// Permissions come from the existing Transfer Policy menu row (can_view / can_add / can_edit / can_delete);
/// the read-only form list used by the window page is also open to anyone who can view Transfer Windows.
/// </summary>
[ApiController]
[Route("api/transfers")]
[Authorize]
public class TransferFormController : TransferBase
{
    public TransferFormController(DbConnectionFactory db) : base(db) { }

    public record FieldInput(string? Key, string Label, string Type, string? Placeholder, string? HelpText, bool DefaultRequired, List<FormOption>? Options, FormValidation? Validation, bool? IsActive);
    public record FormItemInput(int FieldId, bool Required);
    public record FormInput(string Name, string? Description, bool? IsActive, List<FormItemInput>? Items);

    // =========================================================
    // FIELD LIBRARY
    // =========================================================

    private static (string Label, string Type, string? Placeholder, string? Help, string? OptionsJson, string? ValidationJson) CleanField(FieldInput b)
    {
        var label = (b.Label ?? "").Trim();
        if (label.Length is 0 or > 150) throw new TrException("Enter the field label (up to 150 characters).");
        var type = (b.Type ?? "").Trim().ToUpperInvariant();
        if (!TransferForms.FieldTypes.Contains(type)) throw new TrException("Choose a valid field type.");
        var placeholder = string.IsNullOrWhiteSpace(b.Placeholder) ? null : b.Placeholder.Trim();
        var help = string.IsNullOrWhiteSpace(b.HelpText) ? null : b.HelpText.Trim();
        if (placeholder is { Length: > 200 }) throw new TrException("The placeholder is too long (200 characters).");
        if (help is { Length: > 300 }) throw new TrException("The help text is too long (300 characters).");

        // options
        string? optionsJson = null;
        var optionTypes = new[] { "DROPDOWN", "RADIO", "CHECKBOX" };
        if (optionTypes.Contains(type))
        {
            var opts = new List<FormOption>();
            foreach (var o in b.Options ?? new())
            {
                var value = (o.Value ?? "").Trim();
                var text = string.IsNullOrWhiteSpace(o.Label) ? value : o.Label.Trim();
                if (value.Length == 0) continue;
                if (value.Length > 100 || text.Length > 150) throw new TrException("An option is too long.");
                if (opts.Any(x => x.Value.Equals(value, StringComparison.OrdinalIgnoreCase))) throw new TrException($"The option \"{value}\" is repeated.");
                opts.Add(new FormOption { Value = value, Label = text });
            }
            if (opts.Count == 0 && type != "CHECKBOX") throw new TrException("Add at least one option.");
            if (opts.Count > 100) throw new TrException("Use at most 100 options.");
            optionsJson = opts.Count == 0 ? null : JsonSerializer.Serialize(opts, TransferForms.Json);
        }

        // validation: keep only what applies to this type
        var src = b.Validation ?? new FormValidation();
        var v = new FormValidation();
        switch (type)
        {
            case "TEXT":
            case "TEXTAREA":
                if (src.MinLength is < 0 or > 4000 || src.MaxLength is < 1 or > 4000) throw new TrException("Text lengths must be between 0 and 4000.");
                if (src.MinLength != null && src.MaxLength != null && src.MinLength > src.MaxLength) throw new TrException("The minimum length cannot be more than the maximum.");
                v.MinLength = src.MinLength; v.MaxLength = src.MaxLength;
                if (!string.IsNullOrWhiteSpace(src.Pattern))
                {
                    if (src.Pattern.Length > 300) throw new TrException("The pattern is too long.");
                    try { _ = new Regex(src.Pattern, RegexOptions.None, TimeSpan.FromMilliseconds(250)); }
                    catch (ArgumentException) { throw new TrException("The pattern (regular expression) is not valid."); }
                    v.Pattern = src.Pattern;
                    v.PatternMessage = string.IsNullOrWhiteSpace(src.PatternMessage) ? null : src.PatternMessage.Trim()[..Math.Min(src.PatternMessage.Trim().Length, 150)];
                }
                break;
            case "NUMBER":
                if (src.Min != null && src.Max != null && src.Min > src.Max) throw new TrException("The minimum cannot be more than the maximum.");
                v.Min = src.Min; v.Max = src.Max; v.IntegerOnly = src.IntegerOnly;
                break;
            case "DATE":
                if (!string.IsNullOrWhiteSpace(src.MinDate) && !TransferCore.TryDate(src.MinDate, out _)) throw new TrException("The earliest date is not valid.");
                if (!string.IsNullOrWhiteSpace(src.MaxDate) && !TransferCore.TryDate(src.MaxDate, out _)) throw new TrException("The latest date is not valid.");
                if (TransferCore.TryDate(src.MinDate, out var d1) && TransferCore.TryDate(src.MaxDate, out var d2) && d1 > d2) throw new TrException("The earliest date cannot be after the latest date.");
                v.MinDate = string.IsNullOrWhiteSpace(src.MinDate) ? null : src.MinDate; v.MaxDate = string.IsNullOrWhiteSpace(src.MaxDate) ? null : src.MaxDate;
                break;
            case "CHECKBOX":
                if (optionsJson != null)
                {
                    if (src.MinSelected is < 0 || src.MaxSelected is < 1) throw new TrException("Check the minimum and maximum number of choices.");
                    if (src.MinSelected != null && src.MaxSelected != null && src.MinSelected > src.MaxSelected) throw new TrException("The minimum choices cannot be more than the maximum.");
                    v.MinSelected = src.MinSelected; v.MaxSelected = src.MaxSelected;
                }
                break;
            case "FILE":
                var exts = (src.AllowedExt ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(x => x.TrimStart('.').ToLowerInvariant()).Distinct().ToList();
                if (exts.Any(x => !Regex.IsMatch(x, "^[a-z0-9]{1,10}$"))) throw new TrException("File types must be plain extensions such as pdf, jpg, png.");
                if (exts.Any(x => !TransferCore.DocumentExtensions.Contains(x))) throw new TrException(TransferCore.DocumentRule);
                v.AllowedExt = exts.Count == 0 ? null : string.Join(",", exts);
                if (src.MaxSizeMb is <= 0 or > 100) throw new TrException("The maximum file size must be between 0 and 100 MB.");
                v.MaxSizeMb = src.MaxSizeMb;
                break;
        }
        var vJson = JsonSerializer.Serialize(v, TransferForms.Json);
        return (label, type, placeholder, help, optionsJson, vJson == "{}" ? null : vJson);
    }

    private static object FieldDto(TransferForms.FieldRow r, int usedIn) => new
    {
        id = r.Id, key = r.FieldKey, label = r.Label, type = r.FieldType, placeholder = r.Placeholder, helpText = r.HelpText,
        defaultRequired = r.IsRequired == 1, options = TransferForms.ParseOptions(r.OptionsJson), validation = TransferForms.ParseValidation(r.ValidationJson),
        isActive = r.IsActive == 1, usedIn
    };

    [HttpGet("fields")]
    public Task<IActionResult> Fields() => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_view", "view the form fields");
        var rows = (await c.QueryAsync<TransferForms.FieldRow>($"SELECT {TransferForms.FieldCols} FROM tr_form_field f ORDER BY f.label")).ToList();
        var used = (await c.QueryAsync("SELECT field_id AS f, COUNT(*) AS n FROM tr_form_item GROUP BY field_id"))
            .ToDictionary(x => Convert.ToInt32(((IDictionary<string, object>)x)["f"]), x => Convert.ToInt32(((IDictionary<string, object>)x)["n"]));
        return rows.Select(r => FieldDto(r, used.GetValueOrDefault(r.Id))).ToList();
    });

    [HttpPost("fields")]
    public Task<IActionResult> CreateField([FromBody] FieldInput b)
    {
        var by = MyId();
        return Run(async c =>
        {
            await RequireMenuAsync(c, TrMenus.Policy, "can_add", "add form fields");
            var key = (b.Key ?? "").Trim().ToLowerInvariant();
            if (!TransferForms.KeyRx.IsMatch(key)) throw new TrException("The field key must be 2 to 40 characters: small letters, digits or underscores, starting with a letter.");
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form_field WHERE field_key=@key", new { key }) > 0) throw new TrException($"A field with the key \"{key}\" already exists.", 409);

            var f = CleanField(b);
            await c.ExecuteAsync(@"INSERT INTO tr_form_field (field_key,label,field_type,placeholder,help_text,is_required,options_json,validation_json,is_active,created_by)
                VALUES (@key,@Label,@Type,@Placeholder,@Help,@req,@OptionsJson,@ValidationJson,@act,@by)",
                new { key, f.Label, f.Type, f.Placeholder, f.Help, req = b.DefaultRequired ? 1 : 0, f.OptionsJson, f.ValidationJson, act = b.IsActive == false ? 0 : 1, by });
            return new { id = await c.ExecuteScalarAsync<int>("SELECT LAST_INSERT_ID()") };
        });
    }

    // the key never changes after creation (forms and old answers refer to it)
    [HttpPut("fields/{id:int}")]
    public Task<IActionResult> UpdateField(int id, [FromBody] FieldInput b) => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_edit", "change form fields");
        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form_field WHERE id=@id", new { id }) == 0) throw new TrException("Field not found.", 404);
        var f = CleanField(b);
        await c.ExecuteAsync(@"UPDATE tr_form_field SET label=@Label, field_type=@Type, placeholder=@Placeholder, help_text=@Help, is_required=@req, options_json=@OptionsJson, validation_json=@ValidationJson, is_active=@act WHERE id=@id",
            new { id, f.Label, f.Type, f.Placeholder, f.Help, req = b.DefaultRequired ? 1 : 0, f.OptionsJson, f.ValidationJson, act = b.IsActive == false ? 0 : 1 });
        return new { message = "Saved. Forms that use this field now show the change; requests already submitted are not affected." };
    });

    [HttpDelete("fields/{id:int}")]
    public Task<IActionResult> DeleteField(int id) => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_delete", "delete form fields");
        var used = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form_item WHERE field_id=@id", new { id });
        if (used > 0) throw new TrException($"This field is used in {used} form(s). Remove it from those forms first, or switch it off instead.", 409);
        await c.ExecuteAsync("DELETE FROM tr_form_field WHERE id=@id", new { id });
        return new { message = "Deleted." };
    });

    // =========================================================
    // FORMS
    // =========================================================

    // GET forms/options - id and name of the active forms, for the type and window dropdowns
    [HttpGet("forms/options")]
    public Task<IActionResult> FormOptions() => Run(async c =>
    {
        await RequireAnyMenuAsync(c, "can_view", "see the transfer forms", TrMenus.Policy, TrMenus.Windows);
        return (await c.QueryAsync("SELECT id AS id, name AS name FROM tr_form WHERE is_active=1 ORDER BY name")).ToDictList();
    });

    [HttpGet("forms")]
    public Task<IActionResult> Forms() => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_view", "view the transfer forms");
        return (await c.QueryAsync(@"SELECT f.id AS id, f.name AS name, f.description AS description, f.is_active AS isActive,
                (SELECT COUNT(*) FROM tr_form_item it WHERE it.form_id = f.id) AS fieldCount,
                (SELECT COUNT(*) FROM tr_type t WHERE t.form_id = f.id) + (SELECT COUNT(*) FROM tr_window w WHERE w.form_id = f.id) + (SELECT COUNT(*) FROM tr_category ca WHERE ca.form_id = f.id) AS assignedTo,
                (SELECT COUNT(*) FROM tr_request_form rf WHERE rf.form_id = f.id) AS usedByRequests
            FROM tr_form f ORDER BY f.name")).ToDictList();
    });

    [HttpGet("forms/{id:int}")]
    public Task<IActionResult> GetForm(int id) => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_view", "view the transfer forms");
        var f = await c.QueryFirstOrDefaultAsync("SELECT id, name, description, is_active FROM tr_form WHERE id=@id", new { id }) as IDictionary<string, object>
            ?? throw new TrException("Form not found.", 404);
        var items = (await c.QueryAsync("SELECT field_id AS fieldId, is_required AS required FROM tr_form_item WHERE form_id=@id ORDER BY sort_order, id", new { id })).ToDictList();
        return new { id, name = f["name"], description = f["description"] is DBNull ? null : f["description"], isActive = Convert.ToInt32(f["is_active"]) == 1, items };
    });

    private static async Task<(string Name, string? Description, List<FormItemInput> Items)> CleanFormAsync(IDbConnection c, FormInput b, int? existingId)
    {
        var name = (b.Name ?? "").Trim();
        if (name.Length is < 2 or > 120) throw new TrException("Enter the form name (2 to 120 characters).");
        var desc = string.IsNullOrWhiteSpace(b.Description) ? null : b.Description.Trim();
        if (desc is { Length: > 300 }) throw new TrException("The description is too long (300 characters).");
        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form WHERE name=@name AND (@id IS NULL OR id<>@id)", new { name, id = existingId }) > 0)
            throw new TrException($"A form named \"{name}\" already exists.", 409);

        var items = (b.Items ?? new()).GroupBy(x => x.FieldId).Select(g => g.First()).ToList();
        if (items.Count == 0) throw new TrException("Add at least one field to the form.");
        if (items.Count > 60) throw new TrException("A form can have at most 60 fields.");
        var ids = items.Select(x => x.FieldId).ToList();
        var ok = (await c.QueryAsync<int>("SELECT id FROM tr_form_field WHERE id IN @ids AND is_active=1", new { ids })).ToHashSet();
        var bad = ids.FirstOrDefault(x => !ok.Contains(x));
        if (bad != 0) throw new TrException("One of the fields no longer exists or is switched off. Remove it from the form.");
        return (name, desc, items);
    }

    private static async Task SaveItemsAsync(IDbConnection c, IDbTransaction tx, int formId, List<FormItemInput> items)
    {
        await c.ExecuteAsync("DELETE FROM tr_form_item WHERE form_id=@formId", new { formId }, tx);
        var order = 0;
        foreach (var it in items)
            await c.ExecuteAsync("INSERT INTO tr_form_item (form_id, field_id, sort_order, is_required) VALUES (@formId,@f,@o,@r)", new { formId, f = it.FieldId, o = ++order * 10, r = it.Required ? 1 : 0 }, tx);
    }

    [HttpPost("forms")]
    public Task<IActionResult> CreateForm([FromBody] FormInput b)
    {
        var by = MyId();
        return Run(async c =>
        {
            await RequireMenuAsync(c, TrMenus.Policy, "can_add", "create transfer forms");
            var (name, desc, items) = await CleanFormAsync(c, b, null);
            using var tx = c.BeginTransaction();
            await c.ExecuteAsync("INSERT INTO tr_form (name, description, is_active, created_by) VALUES (@name,@desc,@act,@by)", new { name, desc, act = b.IsActive == false ? 0 : 1, by }, tx);
            var id = await c.ExecuteScalarAsync<int>("SELECT LAST_INSERT_ID()", transaction: tx);
            await SaveItemsAsync(c, tx, id, items);
            tx.Commit();
            return new { id };
        });
    }

    [HttpPut("forms/{id:int}")]
    public Task<IActionResult> UpdateForm(int id, [FromBody] FormInput b) => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_edit", "change transfer forms");
        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form WHERE id=@id", new { id }) == 0) throw new TrException("Form not found.", 404);
        var (name, desc, items) = await CleanFormAsync(c, b, id);
        var active = b.IsActive == false ? 0 : 1;
        if (active == 0)
        {
            var assigned = await c.ExecuteScalarAsync<int>("SELECT (SELECT COUNT(*) FROM tr_type WHERE form_id=@id) + (SELECT COUNT(*) FROM tr_window WHERE form_id=@id) + (SELECT COUNT(*) FROM tr_category WHERE form_id=@id)", new { id });
            if (assigned > 0) throw new TrException("This form is assigned to a transfer type, reason category or window. Assign a different form before switching it off.", 409);
        }
        using var tx = c.BeginTransaction();
        await c.ExecuteAsync("UPDATE tr_form SET name=@name, description=@desc, is_active=@active WHERE id=@id", new { id, name, desc, active }, tx);
        await SaveItemsAsync(c, tx, id, items);
        tx.Commit();
        return new { message = "Saved. Requests already submitted keep the form they were filled with." };
    });

    [HttpPost("forms/{id:int}/clone")]
    public Task<IActionResult> CloneForm(int id)
    {
        var by = MyId();
        return Run(async c =>
        {
            await RequireMenuAsync(c, TrMenus.Policy, "can_add", "create transfer forms");
            var src = await c.QueryFirstOrDefaultAsync("SELECT name, description FROM tr_form WHERE id=@id", new { id }) as IDictionary<string, object> ?? throw new TrException("Form not found.", 404);
            var baseName = Convert.ToString(src["name"]) ?? "Form";
            var name = $"{baseName} (copy)";
            for (var n = 2; await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form WHERE name=@name", new { name }) > 0; n++) name = $"{baseName} (copy {n})";
            if (name.Length > 120) name = name[..120];

            using var tx = c.BeginTransaction();
            await c.ExecuteAsync("INSERT INTO tr_form (name, description, is_active, created_by) VALUES (@name,@d,1,@by)", new { name, d = src["description"] is DBNull ? null : Convert.ToString(src["description"]), by }, tx);
            var nid = await c.ExecuteScalarAsync<int>("SELECT LAST_INSERT_ID()", transaction: tx);
            await c.ExecuteAsync("INSERT INTO tr_form_item (form_id, field_id, sort_order, is_required) SELECT @nid, field_id, sort_order, is_required FROM tr_form_item WHERE form_id=@id", new { nid, id }, tx);
            tx.Commit();
            return new { id = nid };
        });
    }

    // a form that is assigned somewhere cannot be deleted; one that was already used by requests is switched off (history stays readable)
    [HttpDelete("forms/{id:int}")]
    public Task<IActionResult> DeleteForm(int id) => Run(async c =>
    {
        await RequireMenuAsync(c, TrMenus.Policy, "can_delete", "delete transfer forms");
        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_form WHERE id=@id", new { id }) == 0) throw new TrException("Form not found.", 404);
        var assigned = await c.ExecuteScalarAsync<int>("SELECT (SELECT COUNT(*) FROM tr_type WHERE form_id=@id) + (SELECT COUNT(*) FROM tr_window WHERE form_id=@id) + (SELECT COUNT(*) FROM tr_category WHERE form_id=@id)", new { id });
        if (assigned > 0) throw new TrException($"This form is assigned to {assigned} transfer type(s), reason categor(ies) or window(s). Assign a different form there first.", 409);

        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_request_form WHERE form_id=@id", new { id }) > 0)
        {
            await c.ExecuteAsync("UPDATE tr_form SET is_active=0 WHERE id=@id", new { id });
            return new { message = "Requests were submitted with this form, so it was switched off and kept for their history instead of being deleted." };
        }
        await c.ExecuteAsync("DELETE FROM tr_form WHERE id=@id", new { id });
        return new { message = "Deleted." };
    });
}