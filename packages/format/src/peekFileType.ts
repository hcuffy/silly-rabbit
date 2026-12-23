import { isMap, isScalar } from "yaml";
import { openSourceDocument } from "./sourceDocument.js";

export function peekRabbitFileType(source: string): string | undefined {
  const opened = openSourceDocument("peek", source);
  if (opened.errors.length > 0 || !isMap(opened.source.document.contents)) {
    return undefined;
  }
  const fileType = opened.source.document.contents.get("fileType", true);
  return isScalar(fileType) && typeof fileType.value === "string" ? fileType.value : undefined;
}
