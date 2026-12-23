import { CHROMIUM_SANDBOX_DISABLED_ENVIRONMENT_VARIABLE, isChromiumSandboxDisabled } from "@silly-rabbit/shared";
import { chromium, type Browser, type LaunchOptions } from "playwright";

export type ChromiumLaunchOptions = Pick<LaunchOptions, "headless">;

export function buildChromiumLaunchOptions(options: ChromiumLaunchOptions = {}, environment: NodeJS.ProcessEnv = process.env): LaunchOptions {
  return {
    ...options,
    chromiumSandbox: !isChromiumSandboxDisabled(environment[CHROMIUM_SANDBOX_DISABLED_ENVIRONMENT_VARIABLE]),
  };
}

export function launchChromium(options: ChromiumLaunchOptions = {}): Promise<Browser> {
  return chromium.launch(buildChromiumLaunchOptions(options));
}
