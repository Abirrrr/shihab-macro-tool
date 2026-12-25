using System.Runtime.InteropServices;

namespace ShihabMacroTool.ClipboardCompanion.Clipboard;

internal interface ICompanionWindow : IDisposable
{
    nint Handle { get; }
}

internal interface ICompanionWindowFactory
{
    ICompanionWindow Create();
}

internal sealed class CompanionWindowFactory : ICompanionWindowFactory
{
    public ICompanionWindow Create() => CompanionWindow.Create();
}

/// <summary>
/// Hidden message-only window that safely owns OpenClipboard calls on Windows.
/// Uses unmanaged CallersOnly function pointer so it is 100% NativeAOT safe.
/// </summary>
internal sealed unsafe partial class CompanionWindow : ICompanionWindow
{
    private static int _classCounter;
    private readonly string _className;
    private readonly nint _module;
    private bool _disposed;

    private CompanionWindow(string className, nint module, nint handle)
    {
        _className = className;
        _module = module;
        Handle = handle;
    }

    public nint Handle { get; private set; }

    internal static CompanionWindow Create()
    {
        nint module = GetModuleHandle(null);
        if (module == nint.Zero)
        {
            throw new InvalidOperationException("GetModuleHandle failed.");
        }

        int suffix = Interlocked.Increment(ref _classCounter);
        string className = $"ShihabMacroTool.Companion.{Environment.ProcessId}.{suffix}";

        fixed (char* classNamePtr = className)
        {
            var wc = new WindowClassEx
            {
                Size = checked((uint)sizeof(WindowClassEx)),
                Instance = module,
                WindowProcedure = (nint)(delegate* unmanaged[Stdcall]<nint, uint, nuint, nint, nint>)&WindowProc,
                ClassName = classNamePtr,
            };

            if (RegisterClassEx(&wc) == 0)
            {
                throw new InvalidOperationException("RegisterClassEx failed.");
            }
        }

        nint handle = CreateWindowEx(
            0,
            className,
            "Shihab Macro Tool Companion",
            0,
            0,
            0,
            0,
            0,
            nint.Zero,
            nint.Zero,
            module,
            nint.Zero);

        if (handle == nint.Zero)
        {
            _ = UnregisterClass(className, module);
            throw new InvalidOperationException("CreateWindowEx failed.");
        }

        return new CompanionWindow(className, module, handle);
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;

        if (Handle != nint.Zero)
        {
            _ = DestroyWindow(Handle);
            Handle = nint.Zero;
        }
        _ = UnregisterClass(_className, _module);
    }

    [UnmanagedCallersOnly(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvStdcall)])]
    private static nint WindowProc(nint window, uint message, nuint wParam, nint lParam) =>
        DefWindowProc(window, message, wParam, lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowClassEx
    {
        internal uint Size;
        internal uint Style;
        internal nint WindowProcedure;
        internal int ClassExtra;
        internal int WindowExtra;
        internal nint Instance;
        internal nint Icon;
        internal nint Cursor;
        internal nint Background;
        internal char* MenuName;
        internal char* ClassName;
        internal nint IconSmall;
    }

    [LibraryImport("kernel32.dll", EntryPoint = "GetModuleHandleW", StringMarshalling = StringMarshalling.Utf16, SetLastError = true)]
    private static partial nint GetModuleHandle(string? moduleName);

    [LibraryImport("user32.dll", EntryPoint = "RegisterClassExW", SetLastError = true)]
    private static partial ushort RegisterClassEx(WindowClassEx* windowClass);

    [LibraryImport("user32.dll", EntryPoint = "CreateWindowExW", StringMarshalling = StringMarshalling.Utf16, SetLastError = true)]
    private static partial nint CreateWindowEx(
        uint extendedStyle,
        string className,
        string windowName,
        uint style,
        int x,
        int y,
        int width,
        int height,
        nint parent,
        nint menu,
        nint instance,
        nint parameter);

    [LibraryImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DestroyWindow(nint window);

    [LibraryImport("user32.dll", EntryPoint = "UnregisterClassW", StringMarshalling = StringMarshalling.Utf16, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool UnregisterClass(string className, nint instance);

    [LibraryImport("user32.dll", EntryPoint = "DefWindowProcW")]
    private static partial nint DefWindowProc(nint window, uint message, nuint wParam, nint lParam);
}
