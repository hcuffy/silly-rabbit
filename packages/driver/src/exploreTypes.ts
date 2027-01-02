import type { CapturedObservation } from "@silly-rabbit/engine";
import type { AuditConfig, AuthOutcome, RouteScope, RunMode, SessionRecordingStep } from "@silly-rabbit/shared";
import type { Browser, BrowserContext } from "playwright";
import type { AgentExploration } from "./agent/agentExploration.js";
import type { ObservationContext } from "./agent/agentSession.js";
import type { CharterNavConfig } from "./charter.js";
import type { SuspectCheck } from "./confirmCapture.js";
import type { LoginCreds } from "./login.js";
import type { NavigationGuardOptions } from "./navigationGuard.js";
import type { BrowserStorageState } from "./storageStateStore.js";
import type { StepThumbnailOptions } from "./stepThumbnail.js";
import type { VideoRecordingRequest } from "./videoRecording.js";

export interface ActionDescriptor {
  role: string;
  accessibleName: string;
}

export interface ExploreOptions {
  charter: string;
  mode?: RunMode;
  routes?: RouteScope;
  baseUrl: string;
  browser: Browser;
  loginCreds?: LoginCreds;
  storageState?: string | BrowserStorageState;
  storageStateCapturedAt?: Date;
  loginUrl?: string;
  onAuthOutcome?: (outcome: AuthOutcome) => Promise<void> | void;
  installRoutes?: (context: BrowserContext) => Promise<void>;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  isNavigationAllowed?: NavigationGuardOptions["isNavigationAllowed"];
  maxSteps?: number;
  charterNav?: CharterNavConfig;
  recordVideo?: VideoRecordingRequest;
  agent?: AgentExploration;
  audit?: AuditConfig;
  isSuspectObservation?: SuspectCheck;
  stepThumbnails?: StepThumbnailOptions;
  onRecordedSteps?: (steps: SessionRecordingStep[]) => Promise<void> | void;
  onObservation?: (observation: CapturedObservation, index: number, context: ObservationContext) => Promise<void> | void;
}
