using System.Buffers;
using System.Globalization;
using System.Text.Json;
using ShihabMacroTool.ClipboardCompanion.Clipboard;

namespace ShihabMacroTool.ClipboardCompanion.Protocol;

internal enum HostErrorCode
{
    InvalidRequest,
    UnsupportedProtocol,
    InvalidPng,
    ImageTooLarge,
    ImageDecodeFailed,
    ClipboardBusy,
    ClipboardOpenFailed,
    ClipboardWriteFailed,
    ClipboardCloseFailed,
    ForegroundUnavailable,
    PasteBusy,
    NotForeground,
    ClipboardChanged,
    UnsafeKeyboardState,
    InputInjectionFailed,
    Indeterminate,
    InternalFailure,
}

internal abstract record CompanionRequest(string RequestId, int ProtocolVersion);

internal sealed record GetCapabilitiesRequest(string RequestId, int ProtocolVersion)
    : CompanionRequest(RequestId, ProtocolVersion);

internal sealed record WriteImagePngRequest(string RequestId, int ProtocolVersion, byte[] PngBytes)
    : CompanionRequest(RequestId, ProtocolVersion);

internal sealed record CapturePasteContextRequest(string RequestId, int ProtocolVersion)
    : CompanionRequest(RequestId, ProtocolVersion);

internal sealed record PasteClipboardRequest(
    string RequestId,
    int ProtocolVersion,
    nint ExpectedForegroundHwnd,
    nint ExpectedRootHwnd,
    uint ExpectedProcessId,
    uint ExpectedClipboardSequenceNumber)
    : CompanionRequest(RequestId, ProtocolVersion);

internal readonly record struct ProtocolParseResult(
    CompanionRequest? Request,
    string? RequestId,
    HostErrorCode? Error);

internal static class ProtocolCodec
{
    internal static string ErrorCodeString(HostErrorCode code) => code switch
    {
        HostErrorCode.InvalidRequest => "invalid_request",
        HostErrorCode.UnsupportedProtocol => "unsupported_protocol",
        HostErrorCode.InvalidPng => "invalid_png",
        HostErrorCode.ImageTooLarge => "image_too_large",
        HostErrorCode.ImageDecodeFailed => "image_decode_failed",
        HostErrorCode.ClipboardBusy => "clipboard_busy",
        HostErrorCode.ClipboardOpenFailed => "clipboard_open_failed",
        HostErrorCode.ClipboardWriteFailed => "clipboard_write_failed",
        HostErrorCode.ClipboardCloseFailed => "clipboard_close_failed",
        HostErrorCode.ForegroundUnavailable => "foreground_unavailable",
        HostErrorCode.PasteBusy => "paste_busy",
        HostErrorCode.NotForeground => "not_foreground",
        HostErrorCode.ClipboardChanged => "clipboard_changed",
        HostErrorCode.UnsafeKeyboardState => "unsafe_keyboard_state",
        HostErrorCode.InputInjectionFailed => "input_injection_failed",
        HostErrorCode.Indeterminate => "indeterminate",
        _ => "internal_failure",
    };

    internal static ProtocolParseResult Parse(ReadOnlySpan<byte> utf8Json)
    {
        string? requestId = null;
        int? protocolVersion = null;
        string? command = null;
        string? pngBase64 = null;
        string? expectedForeground = null;
        string? expectedRoot = null;
        uint? expectedPid = null;
        uint? expectedSeq = null;

        try
        {
            var reader = new Utf8JsonReader(utf8Json, new JsonReaderOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 8,
            });

            if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            {
                return new ProtocolParseResult(null, null, HostErrorCode.InvalidRequest);
            }

            while (reader.Read())
            {
                if (reader.TokenType == JsonTokenType.EndObject)
                {
                    break;
                }

                if (reader.TokenType != JsonTokenType.PropertyName)
                {
                    return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
                }

                string prop = reader.GetString() ?? string.Empty;
                if (!reader.Read())
                {
                    return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
                }

                switch (prop)
                {
                    case "requestId" when reader.TokenType == JsonTokenType.String:
                        requestId = reader.GetString();
                        break;
                    case "protocolVersion" when reader.TokenType == JsonTokenType.Number && reader.TryGetInt32(out int ver):
                        protocolVersion = ver;
                        break;
                    case "command" when reader.TokenType == JsonTokenType.String:
                        command = reader.GetString();
                        break;
                    case "pngBase64" when reader.TokenType == JsonTokenType.String:
                        pngBase64 = reader.GetString();
                        break;
                    case "expectedForegroundHwnd" when reader.TokenType == JsonTokenType.String:
                        expectedForeground = reader.GetString();
                        break;
                    case "expectedRootHwnd" when reader.TokenType == JsonTokenType.String:
                        expectedRoot = reader.GetString();
                        break;
                    case "expectedProcessId" when reader.TokenType == JsonTokenType.Number && reader.TryGetUInt32(out uint pid):
                        expectedPid = pid;
                        break;
                    case "expectedClipboardSequenceNumber" when reader.TokenType == JsonTokenType.Number && reader.TryGetUInt32(out uint seq):
                        expectedSeq = seq;
                        break;
                    default:
                        return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
                }
            }
        }
        catch (JsonException)
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
        }

        if (string.IsNullOrWhiteSpace(requestId) || string.IsNullOrWhiteSpace(command) || protocolVersion is null)
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
        }

        if (protocolVersion != HostConstants.ProtocolVersion)
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.UnsupportedProtocol);
        }

        return command switch
        {
            "get-capabilities" => new ProtocolParseResult(
                new GetCapabilitiesRequest(requestId, protocolVersion.Value),
                requestId,
                null),

            "capture-paste-context" => new ProtocolParseResult(
                new CapturePasteContextRequest(requestId, protocolVersion.Value),
                requestId,
                null),

            "write-image-png" => ParseWriteImage(requestId, protocolVersion.Value, pngBase64),

            "paste-clipboard" => ParsePasteClipboard(
                requestId,
                protocolVersion.Value,
                expectedForeground,
                expectedRoot,
                expectedPid,
                expectedSeq),

            _ => new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest),
        };
    }

    private static ProtocolParseResult ParseWriteImage(string requestId, int version, string? pngBase64)
    {
        if (string.IsNullOrEmpty(pngBase64))
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidPng);
        }

        try
        {
            byte[] decoded = Convert.FromBase64String(pngBase64);
            if (decoded.Length == 0 || decoded.Length > HostConstants.MaxPngBytes)
            {
                return new ProtocolParseResult(null, requestId, HostErrorCode.ImageTooLarge);
            }
            return new ProtocolParseResult(new WriteImagePngRequest(requestId, version, decoded), requestId, null);
        }
        catch (FormatException)
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidPng);
        }
    }

    private static ProtocolParseResult ParsePasteClipboard(
        string requestId,
        int version,
        string? fgStr,
        string? rootStr,
        uint? pid,
        uint? seq)
    {
        if (!long.TryParse(fgStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out long fgVal)
            || !long.TryParse(rootStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out long rootVal)
            || fgVal == 0
            || rootVal == 0
            || pid is null or 0
            || seq is null or 0)
        {
            return new ProtocolParseResult(null, requestId, HostErrorCode.InvalidRequest);
        }

        return new ProtocolParseResult(
            new PasteClipboardRequest(requestId, version, (nint)fgVal, (nint)rootVal, pid.Value, seq.Value),
            requestId,
            null);
    }

    internal static byte[] EncodeCapabilities(string requestId)
    {
        var buffer = new ArrayBufferWriter<byte>(256);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteBoolean("ok", true);
            writer.WriteString("requestId", requestId);
            writer.WriteNumber("protocolVersion", HostConstants.ProtocolVersion);
            writer.WriteString("hostVersion", HostConstants.HostVersion);
            writer.WriteBoolean("persistent", true);
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    internal static byte[] EncodeWriteImageSuccess(string requestId, PasteContext? context)
    {
        var buffer = new ArrayBufferWriter<byte>(256);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteBoolean("ok", true);
            writer.WriteString("requestId", requestId);
            if (context is PasteContext ctx)
            {
                WriteContextObject(writer, ctx);
            }
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    internal static byte[] EncodeCaptureContextSuccess(string requestId, PasteContext context)
    {
        var buffer = new ArrayBufferWriter<byte>(256);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteBoolean("ok", true);
            writer.WriteString("requestId", requestId);
            WriteContextObject(writer, context);
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    internal static byte[] EncodePasteSuccess(string requestId)
    {
        var buffer = new ArrayBufferWriter<byte>(128);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteBoolean("ok", true);
            writer.WriteString("requestId", requestId);
            writer.WriteBoolean("pasted", true);
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    internal static byte[] EncodeError(string? requestId, HostErrorCode error)
    {
        var buffer = new ArrayBufferWriter<byte>(160);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteBoolean("ok", false);
            if (requestId is not null)
            {
                writer.WriteString("requestId", requestId);
            }
            writer.WriteString("error", ErrorCodeString(error));
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    private static void WriteContextObject(Utf8JsonWriter writer, PasteContext context)
    {
        writer.WriteStartObject("context");
        writer.WriteString("foregroundHwnd", context.ForegroundHwnd.ToInt64().ToString(CultureInfo.InvariantCulture));
        writer.WriteString("rootHwnd", context.RootHwnd.ToInt64().ToString(CultureInfo.InvariantCulture));
        writer.WriteNumber("processId", context.ProcessId);
        writer.WriteNumber("clipboardSequenceNumber", context.ClipboardSequenceNumber);
        writer.WriteEndObject();
    }
}
