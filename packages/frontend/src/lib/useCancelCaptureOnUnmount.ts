import type { AuthProfileCaptureView } from "@silly-rabbit/shared";
import { useEffect, useMemo, useRef } from "react";
import { cancelAuthProfileCapture } from "./authProfileApiClient.js";

export function useCancelCaptureOnUnmount() {
  const activeCapture = useRef<AuthProfileCaptureView | undefined>(undefined);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      const capture = activeCapture.current;
      if (capture) {
        activeCapture.current = undefined;
        void cancelAuthProfileCapture(capture.name, capture.captureId).catch(() => undefined);
      }
    };
  }, []);

  return useMemo(
    () => ({
      track(capture: AuthProfileCaptureView): boolean {
        if (!isMounted.current) {
          void cancelAuthProfileCapture(capture.name, capture.captureId).catch(() => undefined);
          return false;
        }
        activeCapture.current = capture;
        return true;
      },
      release(): void {
        activeCapture.current = undefined;
      },
    }),
    [],
  );
}
