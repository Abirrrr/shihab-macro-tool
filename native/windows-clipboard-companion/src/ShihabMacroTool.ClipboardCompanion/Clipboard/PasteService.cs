using ShihabMacroTool.ClipboardCompanion.Protocol;

namespace ShihabMacroTool.ClipboardCompanion.Clipboard;

internal readonly record struct PasteContext(
    nint ForegroundHwnd,
    nint RootHwnd,
    uint ProcessId,
    uint ClipboardSequenceNumber);

internal interface IPasteService
{
    (PasteContext? Context, HostErrorCode? Error) CaptureContext();
    HostErrorCode? Paste(PasteClipboardRequest request);
}

internal sealed class PasteService(IPastePlatform platform) : IPasteService
{
    internal const string MutexName = @"Local\ShihabMacroTool.ClipboardCompanion.Paste.v1";

    // LCtrl, RCtrl, LShift, RShift, LAlt, RAlt, LWin, RWin
    private static readonly int[] ModifierKeys = [0xA2, 0xA3, 0xA0, 0xA1, 0xA4, 0xA5, 0x5B, 0x5C];

    internal static readonly PasteInputEvent[] PasteSequence =
    [
        new(PasteVirtualKey.Control, KeyUp: false),
        new(PasteVirtualKey.V, KeyUp: false),
        new(PasteVirtualKey.V, KeyUp: true),
        new(PasteVirtualKey.Control, KeyUp: true),
    ];

    internal static PasteService CreateDefault() => new(new Win32PastePlatform());

    public (PasteContext? Context, HostErrorCode? Error) CaptureContext()
    {
        nint foreground = platform.GetForegroundWindow();
        if (foreground == nint.Zero)
        {
            return (null, HostErrorCode.ForegroundUnavailable);
        }

        nint root = platform.GetRootWindow(foreground);
        uint processId = platform.GetWindowProcessId(foreground);
        uint sequence = platform.GetClipboardSequenceNumber();
        if (root == nint.Zero || processId == 0 || sequence == 0)
        {
            return (null, HostErrorCode.ForegroundUnavailable);
        }

        return (new PasteContext(foreground, root, processId, sequence), null);
    }

    public HostErrorCode? Paste(PasteClipboardRequest request)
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
            return HostErrorCode.PasteBusy;
        }

        try
        {
            nint foreground = platform.GetForegroundWindow();
            if (foreground == nint.Zero || foreground != request.ExpectedForegroundHwnd)
            {
                return HostErrorCode.NotForeground;
            }

            nint root = platform.GetRootWindow(foreground);
            if (root == nint.Zero || root != request.ExpectedRootHwnd)
            {
                return HostErrorCode.NotForeground;
            }

            uint processId = platform.GetWindowProcessId(foreground);
            if (processId == 0 || processId != request.ExpectedProcessId)
            {
                return HostErrorCode.NotForeground;
            }

            uint sequence = platform.GetClipboardSequenceNumber();
            if (sequence == 0 || sequence != request.ExpectedClipboardSequenceNumber)
            {
                return HostErrorCode.ClipboardChanged;
            }

            if (ModifierKeys.Any(platform.IsModifierDown))
            {
                return HostErrorCode.UnsafeKeyboardState;
            }

            PasteInputInjectionResult result = platform.SendInput(PasteSequence);
            return result.InsertedCount switch
            {
                4 => null,
                0 => HostErrorCode.InputInjectionFailed,
                _ => HostErrorCode.Indeterminate,
            };
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }
}
