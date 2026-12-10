using FileStorageServer.Options;
using FileStorageServer.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.Options;

namespace FileStorageServer.Controllers;

[ApiController]
[Route("api/files")]
public class FilesController : ControllerBase
{
    private readonly FileStorageOptions _options;
    private readonly string _publicRoot;
    private readonly string _privateRoot;
    private static readonly FileExtensionContentTypeProvider ContentTypeProvider = new();

    public FilesController(IOptions<FileStorageOptions> options, IWebHostEnvironment env)
    {
        _options = options.Value;

        // Resolve relative to the project's own folder (ContentRootPath),
        // not whatever the current working directory happens to be, so
        // this works the same under `dotnet run`, `dotnet FileStorageServer.dll`,
        // or as a Windows Service with a different startup directory.
        _publicRoot = Path.GetFullPath(Path.Combine(env.ContentRootPath, _options.PublicRoot));
        _privateRoot = Path.GetFullPath(Path.Combine(env.ContentRootPath, _options.PrivateRoot));

        Directory.CreateDirectory(_publicRoot);
        Directory.CreateDirectory(_privateRoot);
    }

    private string RootFor(string type) => type == "public" ? _publicRoot : _privateRoot;

    // =========================================================
    // UPLOAD
    // Server-to-server only (X-Api-Key from HrmsBackend). Never called
    // directly from the browser, so the key never reaches the client.
    // POST /api/files/upload?type=public|secure&category=employee-docs
    //
    // "category" is purely an on-disk organization aid (e.g. so
    // uploads/private/employee-docs/, uploads/private/payslips/ etc. stay
    // separate and easy to browse/back up). It plays no role in access
    // control - that's still entirely type (public/secure) + signature.
    // =========================================================
    [HttpPost("upload")]
    [RequireApiKey]
    [RequestSizeLimit(50_000_000)]
    public async Task<IActionResult> Upload(IFormFile? file, [FromQuery] string type = "secure", [FromQuery] string? category = null)
    {
        if (file == null || file.Length == 0)
            return BadRequest(new { message = "No file uploaded." });

        if (type != "public" && type != "secure")
            return BadRequest(new { message = "type must be 'public' or 'secure'." });

        if (!string.IsNullOrEmpty(category) && !IsSafeCategory(category))
            return BadRequest(new { message = "category can only contain letters, numbers, hyphens and underscores; a sub-folder is written parent/child (for example transfer_docs/2026)." });

        // some folders have their own rules (for example transfer_docs: images and PDF only, and the content is checked)
        var rule = RuleFor(category);
        var ruleExts = rule != null && rule.AllowedExtensions.Length > 0 ? rule.AllowedExtensions : null;
        var maxBytes = rule != null && rule.MaxFileSizeBytes > 0 ? rule.MaxFileSizeBytes : _options.MaxFileSizeBytes;

        if (file.Length > maxBytes)
            return BadRequest(new { message = $"File exceeds the {maxBytes / 1024 / 1024} MB limit." });

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        var allowed = ruleExts ?? _options.AllowedExtensions;
        if (!allowed.Contains(ext))
            return BadRequest(new { message = ruleExts != null ? $"Only {string.Join(", ", allowed)} files are allowed in this folder." : $"File type '{ext}' is not allowed." });

        if (rule != null && rule.VerifyContent && !await ContentMatchesAsync(file, ext))
            return BadRequest(new { message = "The file content does not match its type. Upload a genuine PDF or image." });

        var fileId = Guid.NewGuid().ToString("N");
        var storedFileName = fileId + ext;

        // the folder (and every missing parent, e.g. private/transfer_docs/2026) is created here when it does not exist yet
        var root = RootFor(type);
        var folder = string.IsNullOrEmpty(category) ? root : Path.GetFullPath(Path.Combine(root, category));
        if (!folder.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { message = "Invalid folder." });
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, storedFileName);

        await using (var stream = System.IO.File.Create(path))
        {
            await file.CopyToAsync(stream);
        }

        if (type == "public")
        {
            return Ok(new
            {
                fileId,
                storedFileName,
                originalFileName = file.FileName,
                type,
                category,
                url = $"{_options.PublicBaseUrl}/api/files/public/{storedFileName}"
            });
        }

        // Secure files never get a directly-browsable URL back - the caller
        // has to request a short-lived signed one via /secure/{fileId}/sign
        // whenever it actually needs to show/download the file.
        return Ok(new
        {
            fileId,
            storedFileName,
            originalFileName = file.FileName,
            type,
            category
        });
    }



    // =========================================================
    // PUBLIC FILES - no auth, permanent URL.
    // GET /api/files/public/{storedFileName}
    // =========================================================
    [HttpGet("public/{storedFileName}")]
    public IActionResult GetPublicFile(string storedFileName, [FromQuery] bool download = false, [FromQuery] string? name = null)
    {
        if (!IsSafeStoredFileName(storedFileName))
            return BadRequest();

        var path = Directory.EnumerateFiles(_publicRoot, storedFileName, SearchOption.AllDirectories).FirstOrDefault();
        if (path == null)
            return NotFound();

        var full = Path.GetFullPath(path);
        Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        Response.Headers["X-Content-Type-Options"] = "nosniff";

        return download
            ? PhysicalFile(full, GetContentType(full), SafeDownloadName(name, storedFileName))
            : PhysicalFile(full, GetContentType(full));
    }

    // Server-to-server only now (HrmsBackend sends X-Api-Key). The browser never calls this.
    [HttpPost("secure/{fileId}/sign")]
    [RequireApiKey]
    public IActionResult SignSecureUrl(string fileId, [FromQuery] bool download = false, [FromQuery] string? name = null)
    {
        if (!IsSafeFileId(fileId))
            return BadRequest();

        if (name is { Length: > 200 })
            return BadRequest(new { message = "name is too long." });

        if (FindSecureFile(fileId) == null)
            return NotFound(new { message = "File not found." });

        var expiresAt = DateTimeOffset.UtcNow.AddMinutes(_options.SecureUrlLifetimeMinutes).ToUnixTimeSeconds();
        var signature = SecureUrlSigner.Sign(fileId, expiresAt, _options.SecureSigningKey, download, name);

        var url = $"{_options.PublicBaseUrl}/api/files/secure/{fileId}?exp={expiresAt}&sig={signature}";
        if (download)
            url += $"&download=true&name={Uri.EscapeDataString(name ?? "")}";

        return Ok(new { url, expiresAt });
    }

    [HttpGet("secure/{fileId}")]
    public IActionResult GetSecureFile(string fileId, [FromQuery] long exp, [FromQuery] string? sig,
        [FromQuery] bool download = false, [FromQuery] string? name = null)
    {
        if (!IsSafeFileId(fileId))
            return BadRequest();

        if (!SecureUrlSigner.Validate(fileId, exp, sig, _options.SecureSigningKey, download, name))
            return Unauthorized(new { message = "This link is invalid or has expired. Request a new one." });

        var path = FindSecureFile(fileId);
        if (path == null)
            return NotFound();

        var full = Path.GetFullPath(path);
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";

        return download
            ? PhysicalFile(full, GetContentType(full), SafeDownloadName(name, Path.GetFileName(full)))
            : PhysicalFile(full, GetContentType(full));
    }

    // Helper: strips path characters from the user-visible download name
    private static string SafeDownloadName(string? name, string fallback)
    {
        if (string.IsNullOrWhiteSpace(name)) return fallback;
        var invalid = Path.GetInvalidFileNameChars();
        var clean = string.Concat(name.Where(c => !invalid.Contains(c))).Trim();
        if (clean.Length == 0) return fallback;
        return clean.Length > 150 ? clean[..150] : clean;
    }
    // =========================================================
    // DELETE - server-to-server only, same as upload.
    // DELETE /api/files/{type}/{fileId}
    // =========================================================
    [HttpDelete("{type}/{fileId}")]
    [RequireApiKey]
    public IActionResult Delete(string type, string fileId)
    {
        if (type != "public" && type != "secure")
            return BadRequest(new { message = "type must be 'public' or 'secure'." });

        if (!IsSafeFileId(fileId))
            return BadRequest();

        var match = Directory.EnumerateFiles(RootFor(type), fileId + ".*", SearchOption.AllDirectories).FirstOrDefault();
        if (match == null)
            return NotFound();

        System.IO.File.Delete(match);
        return Ok(new { message = "File deleted." });
    }

    // ---------------------------------------------------------
    // HELPERS
    // ---------------------------------------------------------

    private string? FindSecureFile(string fileId) =>
        Directory.EnumerateFiles(_privateRoot, fileId + ".*", SearchOption.AllDirectories).FirstOrDefault();

    // fileId is always a GUID ("N" format: 32 lowercase hex chars) that we
    // generated ourselves, so this doubles as strict input validation and
    // blocks any path-traversal attempt via the route value.
    private static bool IsSafeFileId(string fileId) =>
        !string.IsNullOrEmpty(fileId) &&
        fileId.Length == 32 &&
        fileId.All(c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));

    // Each folder name: letters, numbers, hyphens, underscores only. A sub-folder is written parent/child
    // (up to 4 levels, e.g. transfer_docs/2026). No "..", no "\", no empty parts, so a category can never be used
    // to write/read outside its own root.
    private static bool IsSafeCategory(string category)
    {
        if (category.Length > 100) return false;
        var parts = category.Split('/');
        return parts.Length <= 4 && parts.All(p => p.Length is > 0 and <= 50 && p.All(c => char.IsLetterOrDigit(c) || c is '-' or '_'));
    }

    // per-folder rules from appsettings (FileStorage:CategoryRules): the folder itself or anything below it
    private CategoryRule? RuleFor(string? category)
    {
        if (string.IsNullOrEmpty(category)) return null;
        return _options.CategoryRules.FirstOrDefault(r =>
            category.Equals(r.Prefix, StringComparison.OrdinalIgnoreCase) || category.StartsWith(r.Prefix + "/", StringComparison.OrdinalIgnoreCase));
    }

    // the first bytes of the file must really be what the extension says (PDF / JPEG / PNG / GIF / WEBP)
    private static async Task<bool> ContentMatchesAsync(IFormFile file, string ext)
    {
        var head = new byte[12];
        int n;
        await using (var st = file.OpenReadStream()) n = await st.ReadAsync(head, 0, head.Length);
        if (n < 4) return false;
        return ext switch
        {
            ".pdf" => head[0] == 0x25 && head[1] == 0x50 && head[2] == 0x44 && head[3] == 0x46,
            ".jpg" or ".jpeg" => head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF,
            ".png" => head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47,
            ".gif" => head[0] == 0x47 && head[1] == 0x49 && head[2] == 0x46 && head[3] == 0x38,
            ".webp" => n >= 12 && head[0] == 0x52 && head[1] == 0x49 && head[2] == 0x46 && head[3] == 0x46 && head[8] == 0x57 && head[9] == 0x45 && head[10] == 0x42 && head[11] == 0x50,
            _ => true
        };
    }

    private static bool IsSafeStoredFileName(string storedFileName)
    {
        if (string.IsNullOrEmpty(storedFileName)) return false;
        var nameOnly = Path.GetFileNameWithoutExtension(storedFileName);
        var ext = Path.GetExtension(storedFileName);
        return IsSafeFileId(nameOnly) && ext.Length is > 1 and <= 10 && !ext.Contains('/') && !ext.Contains('\\');
    }

    private static string GetContentType(string path)
    {
        if (!ContentTypeProvider.TryGetContentType(path, out var contentType))
            contentType = "application/octet-stream";
        return contentType;
    }
}