using System.Buffers.Binary;

namespace ShihabMacroTool.ClipboardCompanion.Protocol;

internal enum FrameReadStatus
{
    Ok,
    EndOfStream,
    InvalidFrame,
    MessageTooLarge,
}

internal readonly record struct FrameReadResult(FrameReadStatus Status, byte[]? Body);

internal static class NativeFraming
{
    internal static FrameReadResult ReadFrame(Stream input)
    {
        Span<byte> header = stackalloc byte[4];
        int read = ReadExact(input, header);
        if (read == 0)
        {
            return new FrameReadResult(FrameReadStatus.EndOfStream, null);
        }

        if (read < 4)
        {
            return new FrameReadResult(FrameReadStatus.InvalidFrame, null);
        }

        uint length = BinaryPrimitives.ReadUInt32LittleEndian(header);
        if (length == 0)
        {
            return new FrameReadResult(FrameReadStatus.InvalidFrame, null);
        }

        if (length > HostConstants.MaxRequestBytes)
        {
            return new FrameReadResult(FrameReadStatus.MessageTooLarge, null);
        }

        byte[] payload = GC.AllocateUninitializedArray<byte>((int)length);
        int bodyRead = ReadExact(input, payload);
        if (bodyRead != payload.Length)
        {
            return new FrameReadResult(FrameReadStatus.InvalidFrame, null);
        }

        return new FrameReadResult(FrameReadStatus.Ok, payload);
    }

    internal static void WriteFrame(Stream output, ReadOnlySpan<byte> payload)
    {
        if (payload.Length == 0 || payload.Length > HostConstants.MaxResponseBytes)
        {
            throw new InvalidOperationException("Invalid native response frame size.");
        }

        Span<byte> header = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(header, (uint)payload.Length);
        output.Write(header);
        output.Write(payload);
        output.Flush();
    }

    private static int ReadExact(Stream stream, Span<byte> buffer)
    {
        int total = 0;
        while (total < buffer.Length)
        {
            int n = stream.Read(buffer[total..]);
            if (n <= 0)
            {
                break;
            }
            total += n;
        }
        return total;
    }
}
