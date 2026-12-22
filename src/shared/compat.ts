// Argument shifting that reproduces citizenfx/screenshot-basic exactly.

export type AnyCallback = (...args: any[]) => void;

function objectOrEmpty(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}

export interface ShiftedScreenshotArgs {
  options: Record<string, unknown>;
  cb: AnyCallback;
}

/** requestScreenshot(options, cb) / requestScreenshot(cb). */
export function shiftScreenshotArgs(options: unknown, cb?: unknown): ShiftedScreenshotArgs {
  if (cb === undefined) {
    return { options: { encoding: 'jpg' }, cb: options as AnyCallback };
  }
  return { options: objectOrEmpty(options), cb: cb as AnyCallback };
}

export interface ShiftedUploadArgs {
  url: string;
  field: string;
  options: Record<string, unknown>;
  cb: AnyCallback;
}

/** requestScreenshotUpload(url, field, options, cb) / requestScreenshotUpload(url, field, cb). */
export function shiftUploadArgs(url: string, field: string, options: unknown, cb?: unknown): ShiftedUploadArgs {
  if (cb === undefined) {
    return { url, field, options: { headers: {}, encoding: 'jpg' }, cb: options as AnyCallback };
  }
  return { url, field, options: objectOrEmpty(options), cb: cb as AnyCallback };
}

/**
 * State of the resource literally named `name`. FiveM's GetResourceState follows `provide`: when no resource has
 * that name it returns the provider's state (fxshot itself, 'starting' during init). So check the resource list
 * for the exact name first and report 'missing' when it is not there.
 */
export function exactResourceState(name: string, resourceNames: string[], getState: (n: string) => string): string {
  return resourceNames.includes(name) ? getState(name) : 'missing';
}

/** All resource names the runtime knows (GetNumResources / GetResourceByFindIndex). */
export function listResourceNames(count: number, byIndex: (i: number) => string | null | undefined): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const n = byIndex(i);
    if (n) out.push(n);
  }
  return out;
}
