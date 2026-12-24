import { hostname } from "node:os";

export interface OwnerProcess {
  host: string;
  pid: number;
}

export function currentProcess(): OwnerProcess {
  return { host: hostname(), pid: process.pid };
}
