using System.Reflection;

namespace ShihabMacroTool.ClipboardCompanion;

internal static class Program
{
    private static int Main(string[] args)
    {
        using Stream stdin = Console.OpenStandardInput();
        using Stream stdout = Console.OpenStandardOutput();

        string expectedOrigin = typeof(Program).Assembly
            .GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == "ExpectedExtensionOrigin")
            ?.Value ?? string.Empty;

        return HostSession.RunLoop(args, stdin, stdout, expectedOrigin);
    }
}
