import "server-only";
import { ensureProfile } from "@/lib/auth";
import type { createClient } from "@/lib/backend/server";
import { logError } from "@/lib/action-utils";

type Db = Awaited<ReturnType<typeof createClient>>;

export type Profile = {
  email: string;
  fullName: string | null;
  /** E.164, or null when the user has not set one. */
  whatsappPhone: string | null;
};

type ProfileRow = {
  email: string;
  full_name: string | null;
  whatsapp_phone: string | null;
};

async function readProfile(db: Db, userId: string) {
  return db
    .from("profiles")
    .select("email, full_name, whatsapp_phone")
    .eq("id", userId)
    .maybeSingle<ProfileRow>();
}

/**
 * The caller's own profile row (RLS also lets members read each other's rows, hence the explicit
 * id filter). Creates the row first when it is missing. Returns null when it cannot be loaded.
 */
export async function loadOwnProfile(
  db: Db,
  userId: string,
): Promise<Profile | null> {
  let { data, error } = await readProfile(db, userId);
  if (!error && !data && (await ensureProfile(db))) {
    ({ data, error } = await readProfile(db, userId));
  }
  if (error || !data) {
    logError("loadOwnProfile: read failed", error);
    return null;
  }
  return {
    email: data.email,
    fullName: data.full_name,
    whatsappPhone: data.whatsapp_phone,
  };
}
