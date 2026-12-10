using System.Data;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Dapper;

namespace HrmsBackend.Services;

// ---------------------------------------------------------------- dynamic request forms
// A form = ordered fields from the reusable field library. The schema is snapshotted with every request,
// so editing or deleting a form later never changes an existing request.

public class FormOption { public string Value { get; set; } = ""; public string Label { get; set; } = ""; }

public class FormValidation
{
    public int? MinLength { get; set; }
    public int? MaxLength { get; set; }
    public string? Pattern { get; set; }
    public string? PatternMessage { get; set; }
    public double? Min { get; set; }
    public double? Max { get; set; }
    public bool IntegerOnly { get; set; }
    public string? MinDate { get; set; }
    public string? MaxDate { get; set; }
    public int? MinSelected { get; set; }
    public int? MaxSelected { get; set; }
    public string? AllowedExt { get; set; }   // "pdf,jpg,png"
    public double? MaxSizeMb { get; set; }    // checked in the browser (the file goes to the file service first)
}

public class FormFieldDef
{
    public int FieldId { get; set; }
    public string Key { get; set; } = "";
    public string Label { get; set; } = "";
    public string Type { get; set; } = "TEXT";
    public string? Placeholder { get; set; }
    public string? HelpText { get; set; }
    public bool Required { get; set; }
    public List<FormOption> Options { get; set; } = new();
    public FormValidation Validation { get; set; } = new();
}

public class FormSchema
{
    public int FormId { get; set; }
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public List<FormFieldDef> Fields { get; set; } = new();
}

public class FormError { public string Key { get; set; } = ""; public string Message { get; set; } = ""; }

public static class TransferForms
{
    public static readonly string[] FieldTypes = { "TEXT", "TEXTAREA", "NUMBER", "DATE", "DROPDOWN", "RADIO", "CHECKBOX", "FILE" };
    public static readonly Regex KeyRx = new("^[a-z][a-z0-9_]{1,39}$", RegexOptions.Compiled);

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    public const string FieldCols = "f.id AS Id, f.field_key AS FieldKey, f.label AS Label, f.field_type AS FieldType, f.placeholder AS Placeholder, f.help_text AS HelpText, f.is_required AS IsRequired, f.options_json AS OptionsJson, f.validation_json AS ValidationJson, f.is_active AS IsActive";

    public class FieldRow
    {
        public int Id { get; set; }
        public string FieldKey { get; set; } = "";
        public string Label { get; set; } = "";
        public string FieldType { get; set; } = "TEXT";
        public string? Placeholder { get; set; }
        public string? HelpText { get; set; }
        public int IsRequired { get; set; }
        public string? OptionsJson { get; set; }
        public string? ValidationJson { get; set; }
        public int IsActive { get; set; }
    }

    private class ItemRow : FieldRow { public int ItemRequired { get; set; } }

    public static List<FormOption> ParseOptions(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? new() : JsonSerializer.Deserialize<List<FormOption>>(json, Json) ?? new(); }
        catch { return new(); }
    }

    public static FormValidation ParseValidation(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? new() : JsonSerializer.Deserialize<FormValidation>(json, Json) ?? new(); }
        catch { return new(); }
    }

    // ---- loading ----
    public static async Task<FormSchema?> LoadSchemaAsync(IDbConnection c, int formId, IDbTransaction? tx = null)
    {
        var form = await c.QueryFirstOrDefaultAsync("SELECT id, name, description FROM tr_form WHERE id=@formId", new { formId }, tx) as IDictionary<string, object>;
        if (form == null) return null;

        var rows = await c.QueryAsync<ItemRow>($@"SELECT {FieldCols}, it.is_required AS ItemRequired
            FROM tr_form_item it JOIN tr_form_field f ON f.id = it.field_id
            WHERE it.form_id=@formId AND f.is_active=1 ORDER BY it.sort_order, it.id", new { formId }, tx);

        return new FormSchema
        {
            FormId = formId,
            Name = Convert.ToString(form["name"]) ?? "",
            Description = form["description"] is DBNull ? null : Convert.ToString(form["description"]),
            Fields = rows.Select(r => new FormFieldDef
            {
                FieldId = r.Id, Key = r.FieldKey, Label = r.Label, Type = r.FieldType, Placeholder = r.Placeholder, HelpText = r.HelpText,
                Required = r.ItemRequired == 1, Options = ParseOptions(r.OptionsJson), Validation = ParseValidation(r.ValidationJson)
            }).ToList()
        };
    }

    // ---- validation of answers (the server is the authority; the browser only helps) ----
    // answers: field key -> JSON value.  FILE answers are objects { fileId, fileName }.
    // strictFiles = false is used by "Check eligibility" (files are uploaded only on submit), so only the file name is required.
    public static (Dictionary<string, object?> Clean, List<FormError> Errors) Validate(FormSchema form, Dictionary<string, JsonElement>? answers, bool strictFiles)
    {
        var clean = new Dictionary<string, object?>();
        var errors = new List<FormError>();

        foreach (var f in form.Fields)
        {
            JsonElement? raw = null;
            if (answers != null && answers.TryGetValue(f.Key, out var v)) raw = Normalize(v);

            var err = ValidateField(f, raw, strictFiles, out var value);
            if (err != null) errors.Add(new FormError { Key = f.Key, Message = err });
            else if (value != null) clean[f.Key] = value;
        }
        return (clean, errors);
    }

    // null / empty text / empty array = "not answered"
    private static JsonElement? Normalize(JsonElement v) => v.ValueKind switch
    {
        JsonValueKind.Null or JsonValueKind.Undefined => null,
        JsonValueKind.String when string.IsNullOrWhiteSpace(v.GetString()) => null,
        JsonValueKind.Array when v.GetArrayLength() == 0 => null,
        _ => v
    };

    private static string? ValidateField(FormFieldDef f, JsonElement? raw, bool strictFiles, out object? value)
    {
        value = null;
        var v = f.Validation ?? new FormValidation();
        var required = $"{f.Label} is required.";

        switch (f.Type)
        {
            case "TEXT":
            case "TEXTAREA":
            {
                if (raw == null) return f.Required ? required : null;
                if (raw.Value.ValueKind != JsonValueKind.String) return $"{f.Label} must be text.";
                var s = (raw.Value.GetString() ?? "").Trim();
                var max = Math.Min(v.MaxLength ?? 4000, 4000);
                if (s.Length > max) return $"{f.Label} can be at most {max} characters.";
                if (v.MinLength != null && s.Length < v.MinLength) return $"{f.Label} needs at least {v.MinLength} characters.";
                if (!string.IsNullOrEmpty(v.Pattern))
                {
                    try { if (!new Regex(v.Pattern, RegexOptions.None, TimeSpan.FromMilliseconds(250)).IsMatch(s)) return string.IsNullOrWhiteSpace(v.PatternMessage) ? $"{f.Label} is not in the expected format." : v.PatternMessage; }
                    catch (ArgumentException) { /* a bad pattern is rejected when the field is saved; ignore here */ }
                    catch (RegexMatchTimeoutException) { return $"{f.Label} is not in the expected format."; }
                }
                value = s;
                return null;
            }
            case "NUMBER":
            {
                if (raw == null) return f.Required ? required : null;
                double d;
                if (raw.Value.ValueKind == JsonValueKind.Number) d = raw.Value.GetDouble();
                else if (raw.Value.ValueKind == JsonValueKind.String && double.TryParse(raw.Value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)) d = parsed;
                else return $"{f.Label} must be a number.";
                if (v.IntegerOnly && d % 1 != 0) return $"{f.Label} must be a whole number.";
                if (v.Min != null && d < v.Min) return $"{f.Label} must be at least {v.Min:0.##}.";
                if (v.Max != null && d > v.Max) return $"{f.Label} must be at most {v.Max:0.##}.";
                value = v.IntegerOnly ? (object)(long)d : d;
                return null;
            }
            case "DATE":
            {
                if (raw == null) return f.Required ? required : null;
                if (raw.Value.ValueKind != JsonValueKind.String || !TransferCore.TryDate(raw.Value.GetString(), out var d)) return $"{f.Label} is not a valid date.";
                if (TransferCore.TryDate(v.MinDate, out var min) && d < min) return $"{f.Label} cannot be before {min:dd MMM yyyy}.";
                if (TransferCore.TryDate(v.MaxDate, out var max) && d > max) return $"{f.Label} cannot be after {max:dd MMM yyyy}.";
                value = d.ToString("yyyy-MM-dd");
                return null;
            }
            case "DROPDOWN":
            case "RADIO":
            {
                if (raw == null) return f.Required ? required : null;
                var s = raw.Value.ValueKind == JsonValueKind.String ? raw.Value.GetString() : null;
                if (s == null || !f.Options.Any(o => o.Value == s)) return $"Choose a valid option for {f.Label}.";
                value = s;
                return null;
            }
            case "CHECKBOX":
            {
                if (f.Options.Count == 0)   // a single tick box (for example "I confirm")
                {
                    var on = raw != null && raw.Value.ValueKind == JsonValueKind.True;
                    if (f.Required && !on) return $"{f.Label} must be ticked.";
                    value = on;
                    return null;
                }
                var list = new List<string>();
                if (raw != null)
                {
                    if (raw.Value.ValueKind == JsonValueKind.Array) { foreach (var it in raw.Value.EnumerateArray()) if (it.ValueKind == JsonValueKind.String) list.Add(it.GetString()!); }
                    else if (raw.Value.ValueKind == JsonValueKind.String) list.Add(raw.Value.GetString()!);
                    else return $"Choose valid options for {f.Label}.";
                }
                list = list.Distinct().ToList();
                if (list.Any(x => !f.Options.Any(o => o.Value == x))) return $"Choose valid options for {f.Label}.";
                var min = v.MinSelected ?? (f.Required ? 1 : 0);
                if (list.Count < min) return min == 1 ? required : $"Choose at least {min} option(s) for {f.Label}.";
                if (v.MaxSelected != null && list.Count > v.MaxSelected) return $"Choose at most {v.MaxSelected} option(s) for {f.Label}.";
                value = list.ToArray();
                return null;
            }
            case "FILE":
            {
                if (raw == null || raw.Value.ValueKind != JsonValueKind.Object) return f.Required ? required : null;
                string? fileId = raw.Value.TryGetProperty("fileId", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() : null;
                string? fileName = raw.Value.TryGetProperty("fileName", out var b) && b.ValueKind == JsonValueKind.String ? b.GetString()?.Trim() : null;
                if (string.IsNullOrWhiteSpace(fileName)) return f.Required ? required : null;
                if (fileName.Length > 255) return $"The file name for {f.Label} is too long.";
                if (strictFiles && !TransferCore.FileIdRx.IsMatch(fileId ?? "")) return $"{f.Label}: the file was not uploaded properly. Please attach it again.";
                if (!strictFiles) fileId = null;

                // images and PDF only, whatever else the field was configured with
                var allowed = (v.AllowedExt ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(x => x.TrimStart('.').ToLowerInvariant()).Where(x => TransferCore.DocumentExtensions.Contains(x)).ToList();
                if (allowed.Count == 0) allowed = TransferCore.DocumentExtensions.ToList();
                if (!TransferCore.IsAllowedDocumentName(fileName)) return $"{f.Label}: {TransferCore.DocumentRule}";
                var ext = Path.GetExtension(fileName).TrimStart('.').ToLowerInvariant();
                if (!allowed.Contains(ext)) return $"{f.Label}: only {string.Join(", ", allowed)} files are allowed.";

                value = new Dictionary<string, object?> { ["fileId"] = fileId, ["fileName"] = fileName };
                return null;
            }
        }
        return $"{f.Label}: unknown field type.";
    }

    // ---- storing the request's form (snapshot + answers) ----
    public static async Task SaveRequestFormAsync(IDbConnection c, IDbTransaction tx, long requestId, FormSchema form, Dictionary<string, object?> answers, long by)
    {
        await c.ExecuteAsync("INSERT INTO tr_request_form (request_id, form_id, form_name, schema_json, answers_json) VALUES (@requestId,@fid,@name,@schema,@answers)",
            new { requestId, fid = form.FormId, name = form.Name, schema = JsonSerializer.Serialize(form, Json), answers = JsonSerializer.Serialize(answers, Json) }, tx);
        await AddFileDocsAsync(c, tx, requestId, form, answers, by);
    }

    public static async Task ReplaceAnswersAsync(IDbConnection c, IDbTransaction tx, long requestId, FormSchema form, Dictionary<string, object?> answers, long by)
    {
        await c.ExecuteAsync("UPDATE tr_request_form SET answers_json=@answers WHERE request_id=@requestId", new { requestId, answers = JsonSerializer.Serialize(answers, Json) }, tx);
        await AddFileDocsAsync(c, tx, requestId, form, answers, by);
    }

    // uploaded files of FILE fields are also registered as the request's documents, so the existing "open file" link works for them
    private static async Task AddFileDocsAsync(IDbConnection c, IDbTransaction tx, long requestId, FormSchema form, Dictionary<string, object?> answers, long by)
    {
        foreach (var f in form.Fields.Where(x => x.Type == "FILE"))
        {
            if (!answers.TryGetValue(f.Key, out var a) || a is not Dictionary<string, object?> d) continue;
            if (!d.TryGetValue("fileId", out var fid) || fid is not string fileId || !TransferCore.FileIdRx.IsMatch(fileId)) continue;
            var name = Convert.ToString(d.GetValueOrDefault("fileName")) ?? "file";
            var have = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM tr_request_doc WHERE request_id=@requestId AND file_id=@fileId", new { requestId, fileId }, tx);
            if (have > 0) continue;
            var label = f.Label.Length > 100 ? f.Label[..100] : f.Label;
            await c.ExecuteAsync("INSERT INTO tr_request_doc (request_id, label, file_id, file_name, uploaded_by) VALUES (@requestId,@label,@fileId,@name,@by)", new { requestId, label, fileId, name, by }, tx);
        }
    }

    public static async Task<(FormSchema Schema, Dictionary<string, JsonElement> Answers)?> LoadRequestFormAsync(IDbConnection c, long requestId, IDbTransaction? tx = null)
    {
        var row = await c.QueryFirstOrDefaultAsync("SELECT schema_json, answers_json FROM tr_request_form WHERE request_id=@requestId", new { requestId }, tx) as IDictionary<string, object>;
        if (row == null) return null;
        try
        {
            var schema = JsonSerializer.Deserialize<FormSchema>(Convert.ToString(row["schema_json"]) ?? "{}", Json) ?? new FormSchema();
            var answers = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(Convert.ToString(row["answers_json"]) ?? "{}", Json) ?? new();
            return (schema, answers);
        }
        catch { return null; }
    }
}