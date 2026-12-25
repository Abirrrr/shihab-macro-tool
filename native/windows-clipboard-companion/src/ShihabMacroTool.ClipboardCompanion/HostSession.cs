using System.Collections.Concurrent;
using System.Security.Cryptography;
using ShihabMacroTool.ClipboardCompanion.Clipboard;
using ShihabMacroTool.ClipboardCompanion.Protocol;
using ShihabMacroTool.ClipboardCompanion.Security;

namespace ShihabMacroTool.ClipboardCompanion;

/// <summary>
/// Persistent warm Native Messaging host session.
/// Processes unlimited sequential frames over stdin/stdout until Chrome closes the port (EOF),
/// eliminating cold-start overhead on repeated Image triggers and Auto-Paste calls.
/// </summary>
internal static class HostSession
{
    internal static int RunLoop(
        IReadOnlyList<string> args,
        Stream input,
        Stream output,
        string expectedOrigin,
        IImageWriteService? imageWriteService = null,
        IPasteService? pasteService = null)
    {
        if (!OriginValidator.TryValidate(args, expectedOrigin))
        {
            return 2;
        }

        IImageWriteService resolvedImageService = imageWriteService ?? ImageWriteService.CreateDefault();
        IPasteService resolvedPasteService = pasteService ?? PasteService.CreateDefault();

        using var staWorker = new StaClipboardWorker(resolvedImageService);

        while (true)
        {
            FrameReadResult frame = NativeFraming.ReadFrame(input);
            if (frame.Status == FrameReadStatus.EndOfStream)
            {
                return 0;
            }

            if (frame.Status != FrameReadStatus.Ok || frame.Body is null)
            {
                HostErrorCode frameError = frame.Status == FrameReadStatus.MessageTooLarge
                    ? HostErrorCode.ImageTooLarge
                    : HostErrorCode.InvalidRequest;
                NativeFraming.WriteFrame(output, ProtocolCodec.EncodeError(null, frameError));
                return 1;
            }

            byte[] response = HandleRequest(frame.Body, staWorker, resolvedPasteService);
            NativeFraming.WriteFrame(output, response);
        }
    }

    private static byte[] HandleRequest(
        byte[] body,
        StaClipboardWorker staWorker,
        IPasteService pasteService)
    {
        ProtocolParseResult parsed = ProtocolCodec.Parse(body);
        if (parsed.Error is not null || parsed.Request is null)
        {
            return ProtocolCodec.EncodeError(parsed.RequestId, parsed.Error ?? HostErrorCode.InvalidRequest);
        }

        try
        {
            switch (parsed.Request)
            {
                case GetCapabilitiesRequest caps:
                    return ProtocolCodec.EncodeCapabilities(caps.RequestId);

                case CapturePasteContextRequest capture:
                {
                    (PasteContext? context, HostErrorCode? error) = pasteService.CaptureContext();
                    return context is PasteContext captured
                        ? ProtocolCodec.EncodeCaptureContextSuccess(capture.RequestId, captured)
                        : ProtocolCodec.EncodeError(capture.RequestId, error ?? HostErrorCode.ForegroundUnavailable);
                }

                case PasteClipboardRequest paste:
                {
                    HostErrorCode? error = pasteService.Paste(paste);
                    return error is null
                        ? ProtocolCodec.EncodePasteSuccess(paste.RequestId)
                        : ProtocolCodec.EncodeError(paste.RequestId, error.Value);
                }

                case WriteImagePngRequest writeImage:
                {
                    try
                    {
                        HostErrorCode? error = staWorker.WriteImage(writeImage.PngBytes);
                        if (error is not null)
                        {
                            return ProtocolCodec.EncodeError(writeImage.RequestId, error.Value);
                        }

                        // Capture paste context immediately after confirmed write (saves a roundtrip!)
                        (PasteContext? context, _) = pasteService.CaptureContext();
                        return ProtocolCodec.EncodeWriteImageSuccess(writeImage.RequestId, context);
                    }
                    finally
                    {
                        CryptographicOperations.ZeroMemory(writeImage.PngBytes);
                    }
                }

                default:
                    return ProtocolCodec.EncodeError(parsed.RequestId, HostErrorCode.InvalidRequest);
            }
        }
        catch (Exception)
        {
            return ProtocolCodec.EncodeError(parsed.RequestId, HostErrorCode.InternalFailure);
        }
    }

    private sealed class StaClipboardWorker : IDisposable
    {
        private readonly IImageWriteService _service;
        private readonly BlockingCollection<(byte[] Bytes, ManualResetEventSlim Done, Action<HostErrorCode?> Complete)> _queue = new();
        private readonly Thread _thread;
        private bool _disposed;

        internal StaClipboardWorker(IImageWriteService service)
        {
            _service = service;
            _thread = new Thread(Run)
            {
                IsBackground = true,
                Name = "ShihabMacroTool STA Clipboard Worker",
            };
            _thread.SetApartmentState(ApartmentState.STA);
            _thread.Start();
        }

        internal HostErrorCode? WriteImage(byte[] pngBytes)
        {
            HostErrorCode? result = HostErrorCode.InternalFailure;
            using var done = new ManualResetEventSlim(false);
            _queue.Add((pngBytes, done, code => result = code));
            done.Wait();
            return result;
        }

        private void Run()
        {
            foreach (var item in _queue.GetConsumingEnumerable())
            {
                try
                {
                    HostErrorCode? result = _service.Write(item.Bytes);
                    item.Complete(result);
                }
                catch (Exception)
                {
                    item.Complete(HostErrorCode.InternalFailure);
                }
                finally
                {
                    item.Done.Set();
                }
            }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _queue.CompleteAdding();
            _thread.Join(1000);
            _queue.Dispose();
        }
    }
}
