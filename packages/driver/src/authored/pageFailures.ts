import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import type { BrowserContext } from "playwright";

export interface PageFailureAllowances {
  allowHttpStatuses?: number[];
  allowPageErrors?: string[];
}

export interface PageFailureWatch {
  read: () => string[];
}

export function watchPageFailures(context: BrowserContext, allowances: PageFailureAllowances): PageFailureWatch {
  const { allowHttpStatuses = [], allowPageErrors = [] } = allowances;
  const failures: string[] = [];
  context.on("response", (response) => {
    const status = response.status();
    if (status >= 400 && !allowHttpStatuses.includes(status)) {
      failures.push(`HTTP ${status} from ${response.request().method()} ${redactSensitiveQueryValues(response.url())}`);
    }
  });
  context.on("weberror", (webError) => {
    const { message } = webError.error();
    if (!allowPageErrors.some((allowed) => message.includes(allowed))) {
      failures.push(`uncaught page error: ${message.split("\n")[0]}`);
    }
  });
  return { read: () => [...failures] };
}
