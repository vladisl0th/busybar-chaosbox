import { device } from "@shared/device";

/** Stored values: a flat field_id → value map. */
export type SettingsValues = Record<string, unknown>;

/**
 * Reads the app's stored settings through `GET /api/apps/settings`, or null if they cannot be read.
 * Apps may read only their own settings, only by their own id, and cannot write them.
 */
export async function loadValues(appId: string): Promise<SettingsValues | null> {
  try {
    const doc = await device.AppsSettingsGet({ app_id: appId });
    return doc.values ?? null;
  } catch {
    return null;
  }
}
