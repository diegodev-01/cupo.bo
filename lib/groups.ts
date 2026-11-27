import { createClient } from "@/lib/supabase/server";

export type GroupInvite = {
  id: string;
  name: string;
  owner_name: string | null;
  member_count: number;
};

export type ActionState = { error?: string; ok?: boolean } | undefined;

const INVITE_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function isValidInviteCode(code: string) {
  return INVITE_RE.test(code);
}

/** Fetch group preview by invite code (SECURITY DEFINER RPC). Returns null if invalid. */
export async function getGroupByInvite(
  code: string,
): Promise<GroupInvite | null> {
  if (!isValidInviteCode(code)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_group_by_invite", {
    p_invite_code: code,
  });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as GroupInvite;
  return { ...row, member_count: Number(row.member_count) };
}

/** Only allow same-origin relative paths for post-login redirects. */
export function safeNext(
  next: string | null | undefined,
  fallback = "/dashboard",
) {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\")
  ) {
    return fallback;
  }
  return next;
}
