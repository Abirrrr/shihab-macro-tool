using System.Runtime.InteropServices;

namespace ShihabMacroTool.ClipboardCompanion.Clipboard;

internal enum PasteVirtualKey : ushort
{
    Control = 0x11,
    V = 0x56,
}

internal readonly record struct PasteInputEvent(PasteVirtualKey Key, bool KeyUp);

internal readonly record struct PasteInputInjectionResult(
    uint RequestedCount,
    uint InsertedCount,
    int StructSize,
    uint LastError);

internal interface IPastePlatform
{
    nint GetForegroundWindow();
    nint GetRootWindow(nint window);
    uint GetWindowProcessId(nint window);
    uint GetClipboardSequenceNumber();
    bool IsModifierDown(int virtualKey);
    int InputStructSize { get; }
    PasteInputInjectionResult SendInput(IReadOnlyList<PasteInputEvent> events);
}

internal sealed partial class Win32PastePlatform : IPastePlatform
{
    private const uint GaRoot = 2;
    private const uint InputKeyboard = 1;
    private const uint KeyeventfKeyup = 0x0002;

    public nint GetForegroundWindow() => NativeGetForegroundWindow();
    public nint GetRootWindow(nint window) => GetAncestor(window, GaRoot);

    public uint GetWindowProcessId(nint window)
    {
        uint threadId = GetWindowThreadProcessId(window, out uint processId);
        return threadId == 0 ? 0 : processId;
    }

    public uint GetClipboardSequenceNumber() => NativeGetClipboardSequenceNumber();
    public bool IsModifierDown(int virtualKey) => (GetAsyncKeyState(virtualKey) & 0x8000) != 0;
    public int InputStructSize => Marshal.SizeOf<Input>();

    internal static int InputSize => Marshal.SizeOf<Input>();

    public PasteInputInjectionResult SendInput(IReadOnlyList<PasteInputEvent> events)
    {
        var inputs = new Input[events.Count];
        for (int i = 0; i < events.Count; i++)
        {
            inputs[i] = new Input
            {
                Type = InputKeyboard,
                Union = new InputUnion
                {
                    Keyboard = new KeyboardInput
                    {
                        VirtualKey = (ushort)events[i].Key,
                        Flags = events[i].KeyUp ? KeyeventfKeyup : 0,
                    },
                },
            };
        }

        uint requested = checked((uint)inputs.Length);
        int structSize = InputStructSize;
        uint inserted = NativeSendInput(requested, inputs, structSize);
        uint lastError = unchecked((uint)Marshal.GetLastPInvokeError());
        return new PasteInputInjectionResult(requested, inserted, structSize, lastError);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        internal uint Type;
        internal InputUnion Union;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] internal MouseInput Mouse;
        [FieldOffset(0)] internal KeyboardInput Keyboard;
        [FieldOffset(0)] internal HardwareInput Hardware;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        internal int Dx;
        internal int Dy;
        internal uint MouseData;
        internal uint Flags;
        internal uint Time;
        internal nuint ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        internal ushort VirtualKey;
        internal ushort ScanCode;
        internal uint Flags;
        internal uint Time;
        internal nuint ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HardwareInput
    {
        internal uint Message;
        internal ushort ParamL;
        internal ushort ParamH;
    }

    [LibraryImport("user32.dll", EntryPoint = "GetForegroundWindow")]
    private static partial nint NativeGetForegroundWindow();

    [LibraryImport("user32.dll")]
    private static partial nint GetAncestor(nint window, uint flags);

    [LibraryImport("user32.dll")]
    private static partial uint GetWindowThreadProcessId(nint window, out uint processId);

    [LibraryImport("user32.dll", EntryPoint = "GetClipboardSequenceNumber")]
    private static partial uint NativeGetClipboardSequenceNumber();

    [LibraryImport("user32.dll")]
    private static partial short GetAsyncKeyState(int virtualKey);

    [LibraryImport("user32.dll", EntryPoint = "SendInput", SetLastError = true)]
    private static partial uint NativeSendInput(uint count, [In] Input[] inputs, int size);
}
