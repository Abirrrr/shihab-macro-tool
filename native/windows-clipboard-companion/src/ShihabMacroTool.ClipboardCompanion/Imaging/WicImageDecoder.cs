using System.Runtime.InteropServices;

namespace ShihabMacroTool.ClipboardCompanion.Imaging;

internal sealed record DecodedImage(uint Width, uint Height, int Stride, byte[] PremultipliedBgra);

internal interface IImageDecoder
{
    DecodedImage Decode(ValidatedPng png);
}

/// <summary>
/// Direct COM vtable WIC PNG decoder (zero [ComImport], 100% NativeAOT compatible).
/// Decodes validated PNG bytes to 32bpp premultiplied BGRA for CF_DIBV5 clipboard compatibility.
/// </summary>
internal sealed unsafe partial class WicImageDecoder : IImageDecoder
{
    private static readonly Guid ClsidWicImagingFactory = new("cacaf262-9370-4615-a13b-9f5539da4c0a");
    private static readonly Guid IidWicImagingFactory = new("ec5ec8a9-c395-4314-9c77-54d7a935ff70");
    private static readonly Guid ContainerFormatPng = new("1b7cfaf4-713f-473c-bbcd-6137425faeaf");
    private static readonly Guid PixelFormat32BppPbgra = new("6fddc324-4e03-4bfe-b185-3d77768dc910");

    public DecodedImage Decode(ValidatedPng png)
    {
        int comHr = CoInitializeEx(nint.Zero, 0x2); // COINIT_APARTMENTTHREADED
        bool shouldUninitialize = comHr >= 0;
        if (comHr < 0 && comHr != unchecked((int)0x80010106)) // RPC_E_CHANGED_MODE
        {
            Marshal.ThrowExceptionForHR(comHr);
        }

        nint factory = nint.Zero;
        nint stream = nint.Zero;
        nint decoder = nint.Zero;
        nint frame = nint.Zero;
        nint converter = nint.Zero;

        try
        {
            Guid clsid = ClsidWicImagingFactory;
            Guid iid = IidWicImagingFactory;
            ThrowIfFailed(CoCreateInstance(&clsid, nint.Zero, 1, &iid, &factory));

            ThrowIfFailed(CreateStreamOnHGlobal(nint.Zero, true, &stream));
            fixed (byte* srcPtr = png.Bytes)
            {
                uint written = 0;
                // ISequentialStream::Write (vtable slot 4)
                var streamWrite = (delegate* unmanaged[Stdcall]<nint, byte*, uint, uint*, int>)GetVTableSlot(stream, 4);
                ThrowIfFailed(streamWrite(stream, srcPtr, checked((uint)png.Bytes.Length), &written));
            }

            // IStream::Seek (vtable slot 5)
            var streamSeek = (delegate* unmanaged[Stdcall]<nint, long, uint, ulong*, int>)GetVTableSlot(stream, 5);
            ulong newPos = 0;
            ThrowIfFailed(streamSeek(stream, 0, 0, &newPos));

            // IWICImagingFactory::CreateDecoderFromStream (vtable slot 4)
            var createDecoder = (delegate* unmanaged[Stdcall]<nint, nint, nint, int, nint*, int>)GetVTableSlot(factory, 4);
            ThrowIfFailed(createDecoder(factory, stream, nint.Zero, 1, &decoder));

            // IWICBitmapDecoder::GetContainerFormat (vtable slot 5)
            var getContainerFormat = (delegate* unmanaged[Stdcall]<nint, Guid*, int>)GetVTableSlot(decoder, 5);
            Guid container = default;
            ThrowIfFailed(getContainerFormat(decoder, &container));
            if (container != ContainerFormatPng)
            {
                throw new InvalidDataException("Container format is not PNG.");
            }

            // IWICBitmapDecoder::GetFrameCount (vtable slot 12)
            var getFrameCount = (delegate* unmanaged[Stdcall]<nint, uint*, int>)GetVTableSlot(decoder, 12);
            uint frameCount = 0;
            ThrowIfFailed(getFrameCount(decoder, &frameCount));
            if (frameCount != 1)
            {
                throw new InvalidDataException("Multi-frame PNG is unsupported.");
            }

            // IWICBitmapDecoder::GetFrame (vtable slot 13)
            var getFrame = (delegate* unmanaged[Stdcall]<nint, uint, nint*, int>)GetVTableSlot(decoder, 13);
            ThrowIfFailed(getFrame(decoder, 0, &frame));

            // IWICBitmapSource::GetSize (vtable slot 3)
            var frameGetSize = (delegate* unmanaged[Stdcall]<nint, uint*, uint*, int>)GetVTableSlot(frame, 3);
            uint width = 0, height = 0;
            ThrowIfFailed(frameGetSize(frame, &width, &height));
            if (width != png.Width || height != png.Height)
            {
                throw new InvalidDataException("Decoded dimensions do not match PNG header.");
            }

            // IWICImagingFactory::CreateFormatConverter (vtable slot 10)
            var createConverter = (delegate* unmanaged[Stdcall]<nint, nint*, int>)GetVTableSlot(factory, 10);
            ThrowIfFailed(createConverter(factory, &converter));

            // IWICFormatConverter::Initialize (vtable slot 8)
            var initConverter = (delegate* unmanaged[Stdcall]<nint, nint, Guid*, int, nint, double, int, int>)GetVTableSlot(converter, 8);
            Guid dstFormat = PixelFormat32BppPbgra;
            ThrowIfFailed(initConverter(converter, frame, &dstFormat, 0, nint.Zero, 0.0, 0));

            int stride = checked((int)width * 4);
            int size = checked(stride * (int)height);
            if ((ulong)size > HostConstants.MaxDecodedBytes)
            {
                throw new InvalidDataException("Decoded image exceeds pixel budget.");
            }

            byte[] pixels = GC.AllocateUninitializedArray<byte>(size);
            fixed (byte* dstPtr = pixels)
            {
                // IWICBitmapSource::CopyPixels (vtable slot 7)
                var copyPixels = (delegate* unmanaged[Stdcall]<nint, nint, uint, uint, byte*, int>)GetVTableSlot(converter, 7);
                ThrowIfFailed(copyPixels(converter, nint.Zero, checked((uint)stride), checked((uint)size), dstPtr));
            }

            return new DecodedImage(width, height, stride, pixels);
        }
        finally
        {
            ReleaseCom(converter);
            ReleaseCom(frame);
            ReleaseCom(decoder);
            ReleaseCom(stream);
            ReleaseCom(factory);
            if (shouldUninitialize)
            {
                CoUninitialize();
            }
        }
    }

    private static nint GetVTableSlot(nint comPtr, int index)
    {
        nint* vtable = *(nint**)comPtr;
        return vtable[index];
    }

    private static void ReleaseCom(nint comPtr)
    {
        if (comPtr == nint.Zero) return;
        var release = (delegate* unmanaged[Stdcall]<nint, uint>)GetVTableSlot(comPtr, 2);
        _ = release(comPtr);
    }

    private static void ThrowIfFailed(int hr)
    {
        if (hr < 0)
        {
            Marshal.ThrowExceptionForHR(hr);
        }
    }

    [LibraryImport("ole32.dll")]
    private static partial int CoInitializeEx(nint reserved, uint coInit);

    [LibraryImport("ole32.dll")]
    private static partial void CoUninitialize();

    [LibraryImport("ole32.dll")]
    private static partial int CoCreateInstance(
        Guid* classId,
        nint outer,
        uint context,
        Guid* interfaceId,
        nint* instance);

    [LibraryImport("ole32.dll")]
    private static partial int CreateStreamOnHGlobal(
        nint globalMemory,
        [MarshalAs(UnmanagedType.Bool)] bool deleteOnRelease,
        nint* stream);
}
