import {
  isOffscreenWriteTextMessage,
  type OffscreenWriteTextResponse,
} from '../../domain/delivery/protocol';
import { copyTextRepresentations } from '../../infrastructure/clipboard/offscreen-text';

const runtime = (
  globalThis as typeof globalThis & {
    chrome?: {
      runtime?: {
        onMessage: {
          addListener(
            listener: (
              message: unknown,
              sender: unknown,
              sendResponse: (response: OffscreenWriteTextResponse) => void,
            ) => boolean | void,
          ): void;
        };
      };
    };
  }
).chrome?.runtime;

runtime?.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isOffscreenWriteTextMessage(message)) {
    return undefined;
  }

  const failure = copyTextRepresentations(document, {
    plainText: message.plainText,
    safeHtml: message.safeHtml,
  });

  if (failure === undefined) {
    sendResponse({
      ok: true,
      requestId: message.requestId,
    });
  } else {
    sendResponse({
      ok: false,
      requestId: message.requestId,
      error: failure,
    });
  }

  return false;
});
