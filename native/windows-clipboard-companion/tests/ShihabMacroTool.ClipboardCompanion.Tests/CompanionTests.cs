using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using ShihabMacroTool.ClipboardCompanion.Clipboard;
using ShihabMacroTool.ClipboardCompanion.Imaging;
using ShihabMacroTool.ClipboardCompanion.Protocol;
using ShihabMacroTool.ClipboardCompanion.Security;
using Xunit;

namespace ShihabMacroTool.ClipboardCompanion.Tests;

public sealed class CompanionTests
{
    private const string TestOrigin = "chrome-extension://peeadhmggneemibdbdegmaikjekalgdd/";

    [Fact]
    public void OriginValidator_AcceptsExactOrigin_AndRejectsForeignOrigin()
    {
        Assert.True(OriginValidator.TryValidate([TestOrigin], TestOrigin));
        Assert.True(OriginValidator.TryValidate(["chrome-extension://peeadhmggneemibdbdegmaikjekalgdd"], TestOrigin));
        Assert.False(OriginValidator.TryValidate(["chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"], TestOrigin));
        Assert.False(OriginValidator.TryValidate([], TestOrigin));
        Assert.False(OriginValidator.TryValidate([TestOrigin], ""));
    }

    [Fact]
    public void HostSession_ProcessesMultipleSequentialRequestsOverWarmPort()
    {
        using var input = new MemoryStream();
        using var output = new MemoryStream();

        WriteFrame(input, "{\"protocolVersion\":1,\"requestId\":\"r1\",\"command\":\"get-capabilities\"}");
        WriteFrame(input, "{\"protocolVersion\":1,\"requestId\":\"r2\",\"command\":\"capture-paste-context\"}");
        WriteFrame(input, "{\"protocolVersion\":1,\"requestId\":\"r3\",\"command\":\"paste-clipboard\",\"expectedForegroundHwnd\":\"100\",\"expectedRootHwnd\":\"200\",\"expectedProcessId\":555,\"expectedClipboardSequenceNumber\":42}");
        input.Position = 0;

        var fakePaste = new FakePastePlatform
        {
            ForegroundHwnd = (nint)100,
            RootHwnd = (nint)200,
            ProcessId = 555,
            ClipboardSeq = 42,
        };

        int exitCode = HostSession.RunLoop(
            [TestOrigin],
            input,
            output,
            TestOrigin,
            new StubImageWriteService(null),
            new PasteService(fakePaste));

        Assert.Equal(0, exitCode);
        output.Position = 0;

        using JsonDocument r1 = ReadJsonFrame(output);
        Assert.True(r1.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal("r1", r1.RootElement.GetProperty("requestId").GetString());
        Assert.True(r1.RootElement.GetProperty("persistent").GetBoolean());

        using JsonDocument r2 = ReadJsonFrame(output);
        Assert.True(r2.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal("100", r2.RootElement.GetProperty("context").GetProperty("foregroundHwnd").GetString());

        using JsonDocument r3 = ReadJsonFrame(output);
        Assert.True(r3.RootElement.GetProperty("ok").GetBoolean());
        Assert.True(r3.RootElement.GetProperty("pasted").GetBoolean());
        Assert.Equal(1, fakePaste.SendInputCalls);
    }

    [Fact]
    public void PasteService_DeclinesWhenWindowOrClipboardOrModifiersChange()
    {
        var platform = new FakePastePlatform
        {
            ForegroundHwnd = (nint)100,
            RootHwnd = (nint)200,
            ProcessId = 555,
            ClipboardSeq = 42,
        };
        var service = new PasteService(platform);

        // Wrong foreground HWND
        Assert.Equal(
            HostErrorCode.NotForeground,
            service.Paste(new PasteClipboardRequest("p1", 1, (nint)999, (nint)200, 555, 42)));

        // Changed clipboard sequence
        Assert.Equal(
            HostErrorCode.ClipboardChanged,
            service.Paste(new PasteClipboardRequest("p2", 1, (nint)100, (nint)200, 555, 41)));

        // Held modifier key
        platform.HeldModifier = 0xA2;
        Assert.Equal(
            HostErrorCode.UnsafeKeyboardState,
            service.Paste(new PasteClipboardRequest("p3", 1, (nint)100, (nint)200, 555, 42)));

        Assert.Equal(0, platform.SendInputCalls);
    }

    [Fact]
    public void Win32PastePlatform_InputStructSizeIs40BytesOnX64()
    {
        if (Environment.Is64BitProcess)
        {
            Assert.Equal(40, Win32PastePlatform.InputSize);
        }
    }

    [Fact]
    public void PngValidator_AndDibV5Builder_ValidateAndFlipRows()
    {
        byte[] validPng = BuildMinimalPngWithCrc(2, 2);
        PngValidationResult ok = PngValidator.Validate(validPng);
        Assert.Null(ok.Error);
        Assert.Equal(2u, ok.Png!.Width);
        Assert.Equal(2u, ok.Png!.Height);

        // Corrupt a byte -> CRC failure
        byte[] corrupt = (byte[])validPng.Clone();
        corrupt[16] ^= 0xFF;
        Assert.Equal(HostErrorCode.InvalidPng, PngValidator.Validate(corrupt).Error);

        // DibV5Builder bottom-up row flip
        var decoded = new DecodedImage(1, 2, 4, [1, 2, 3, 255, 9, 8, 7, 255]);
        byte[] dib = DibV5Builder.Build(decoded);
        Assert.Equal(124 + 8, dib.Length);
        Assert.Equal([9, 8, 7, 255], dib[124..128]);
        Assert.Equal([1, 2, 3, 255], dib[128..132]);
    }

    private static void WriteFrame(Stream stream, string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        Span<byte> len = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(len, (uint)bytes.Length);
        stream.Write(len);
        stream.Write(bytes);
    }

    private static JsonDocument ReadJsonFrame(Stream stream)
    {
        FrameReadResult frame = NativeFraming.ReadFrame(stream);
        Assert.Equal(FrameReadStatus.Ok, frame.Status);
        return JsonDocument.Parse(frame.Body!);
    }

    private static byte[] BuildMinimalPngWithCrc(uint width, uint height)
    {
        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

        byte[] ihdr = new byte[13];
        BinaryPrimitives.WriteUInt32BigEndian(ihdr.AsSpan(0, 4), width);
        BinaryPrimitives.WriteUInt32BigEndian(ihdr.AsSpan(4, 4), height);
        ihdr[8] = 8; // bit depth
        ihdr[9] = 6; // RGBA
        WriteChunk(ms, "IHDR"u8, ihdr);
        WriteChunk(ms, "IDAT"u8, [0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]);
        WriteChunk(ms, "IEND"u8, []);
        return ms.ToArray();
    }

    private static void WriteChunk(Stream stream, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> buf = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(buf, (uint)data.Length);
        stream.Write(buf);
        stream.Write(type);
        stream.Write(data);

        byte[] crcInput = new byte[4 + data.Length];
        type.CopyTo(crcInput);
        data.CopyTo(crcInput.AsSpan(4));
        BinaryPrimitives.WriteUInt32BigEndian(buf, PngValidator.Crc32(crcInput));
        stream.Write(buf);
    }

    private sealed class StubImageWriteService(HostErrorCode? error) : IImageWriteService
    {
        public HostErrorCode? Write(byte[] pngBytes) => error;
    }

    private sealed class FakePastePlatform : IPastePlatform
    {
        public nint ForegroundHwnd { get; set; }
        public nint RootHwnd { get; set; }
        public uint ProcessId { get; set; }
        public uint ClipboardSeq { get; set; }
        public int? HeldModifier { get; set; }
        public int SendInputCalls { get; private set; }

        public nint GetForegroundWindow() => ForegroundHwnd;
        public nint GetRootWindow(nint window) => RootHwnd;
        public uint GetWindowProcessId(nint window) => ProcessId;
        public uint GetClipboardSequenceNumber() => ClipboardSeq;
        public bool IsModifierDown(int virtualKey) => HeldModifier == virtualKey;
        public int InputStructSize => 40;

        public PasteInputInjectionResult SendInput(IReadOnlyList<PasteInputEvent> events)
        {
            SendInputCalls++;
            return new PasteInputInjectionResult((uint)events.Count, (uint)events.Count, 40, 0);
        }
    }
}
