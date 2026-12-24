import { currentProcess, type OwnerProcess } from "@silly-rabbit/driver";

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

export function isOwnerGone(owner: OwnerProcess | undefined): boolean {
  const self = currentProcess();
  if (!owner || owner.host !== self.host || owner.pid === self.pid) {
    return true;
  }
  return !isProcessAlive(owner.pid);
}
