using System.Runtime.InteropServices;
using ShihabMacroTool.ClipboardCompanion.Imaging;
using ShihabMacroTool.ClipboardCompanion.Protocol;

namespace ShihabMacroTool.ClipboardCompanion.Clipboard;

internal interface IImageWriteService
{
    HostErrorCode? Write(byte[] pngBytes);
}

internal sealed class ImageWriteService(
    IImageDecoder decoder,
    IClipboardPlatform platform,
    ICompanionWindowFactory windowFactory) : IImageWriteService
{
    internal const string MutexName = @"Local\ShihabMacroTool.ClipboardCompanion.Write.v1";
    private static readonly int[] RetryDelaysMs = [10, 20, 40, 80, 160];

    internal static ImageWriteService CreateDefault() => new(
        new WicImageDecoder(),
        new Win32ClipboardPlatform(),
        new CompanionWindowFactory());

    public HostErrorCode? Write(byte[] pngBytes)
    {
        using var mutex = new Mutex(false, MutexName);
        bool acquired;
        try
        {
            acquired = mutex.WaitOne(0);
        }
        catch (AbandonedMutexException)
        {
            acquired = true;
        }

        if (!acquired)
        {
            return HostErrorCode.ClipboardBusy;
        }

        try
        {
            PngValidationResult validation = PngValidator.Validate(pngBytes);
            if (validation.Error is HostErrorCode validationError)
            {
                return validationError;
            }

            DecodedImage decoded;
            try
            {
                decoded = decoder.Decode(validation.Png!);
            }
            catch (Exception ex) when (ex is COMException or InvalidDataException or ArgumentException or OverflowException or OutOfMemoryException)
            {
                return HostErrorCode.ImageDecodeFailed;
            }

            uint pngFormat = platform.RegisterPngFormat();
            if (pngFormat == 0)
            {
                return HostErrorCode.ClipboardWriteFailed;
            }

            try
            {
                using GlobalMemory pngMemory = GlobalMemory.FromBytes(pngBytes);
                using GlobalMemory dibMemory = GlobalMemory.FromDibV5(decoded);
                using ICompanionWindow window = windowFactory.Create();
                if (window.Handle == nint.Zero)
                {
                    return HostErrorCode.ClipboardOpenFailed;
                }

                return WriteTransaction(window.Handle, pngFormat, pngMemory, dibMemory);
            }
            catch (Exception ex) when (ex is InvalidOperationException or OutOfMemoryException or ArgumentException or OverflowException)
            {
                return HostErrorCode.ClipboardWriteFailed;
            }
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }

    private HostErrorCode? WriteTransaction(
        nint ownerWindow,
        uint pngFormat,
        IClipboardMemory png,
        IClipboardMemory dibV5)
    {
        ClipboardOpenResult openResult = OpenWithRetry(ownerWindow);
        if (openResult == ClipboardOpenResult.Contended) return HostErrorCode.ClipboardBusy;
        if (openResult != ClipboardOpenResult.Success) return HostErrorCode.ClipboardOpenFailed;

        HostErrorCode? error = null;
        try
        {
            if (!platform.Empty())
            {
                error = HostErrorCode.ClipboardWriteFailed;
            }
            else if (!platform.Set(pngFormat, png.DangerousHandle))
            {
                error = HostErrorCode.ClipboardWriteFailed;
            }
            else
            {
                png.TransferToSystem();
                if (!platform.Set(Win32ClipboardPlatform.CfDibV5, dibV5.DangerousHandle))
                {
                    error = HostErrorCode.ClipboardWriteFailed;
                    _ = platform.Empty();
                }
                else
                {
                    dibV5.TransferToSystem();
                }
            }
        }
        finally
        {
            if (!platform.Close())
            {
                error = HostErrorCode.ClipboardCloseFailed;
            }
        }

        return error;
    }

    private ClipboardOpenResult OpenWithRetry(nint ownerWindow)
    {
        for (int attempt = 0; attempt <= RetryDelaysMs.Length; attempt++)
        {
            ClipboardOpenResult result = platform.Open(ownerWindow);
            if (result != ClipboardOpenResult.Contended) return result;
            if (attempt < RetryDelaysMs.Length) Thread.Sleep(RetryDelaysMs[attempt]);
        }
        return ClipboardOpenResult.Contended;
    }
}
