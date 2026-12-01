import { formatDocumentText } from "./documentFormatting";

export type FormattingRequest = { text: string; path: string };
export type FormattingResponse = { text: string | null } | { error: string };

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<FormattingRequest>) => void) | null;
  postMessage(message: FormattingResponse): void;
};

scope.onmessage = async ({ data }) => {
  try {
    scope.postMessage({ text: await formatDocumentText(data.text, data.path) });
  } catch (reason) {
    scope.postMessage({ error: reason instanceof Error ? reason.message : String(reason) });
  }
};
