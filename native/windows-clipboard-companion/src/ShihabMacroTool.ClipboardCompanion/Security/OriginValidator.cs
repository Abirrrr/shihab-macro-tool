namespace ShihabMacroTool.ClipboardCompanion.Security;

internal static class OriginValidator
{
    internal static bool TryValidate(IReadOnlyList<string> args, string expectedOrigin)
    {
        if (string.IsNullOrWhiteSpace(expectedOrigin))
        {
            return false;
        }

        string normalizedExpected = NormalizeOrigin(expectedOrigin);
        if (!normalizedExpected.StartsWith("chrome-extension://", StringComparison.Ordinal))
        {
            return false;
        }

        foreach (string arg in args)
        {
            if (string.Equals(NormalizeOrigin(arg), normalizedExpected, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static string NormalizeOrigin(string value)
    {
        string trimmed = value.Trim();
        return trimmed.EndsWith('/') ? trimmed : trimmed + "/";
    }
}
