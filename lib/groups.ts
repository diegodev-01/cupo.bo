import { createClient } from "@/lib/supabase/server";

export type GroupInvite = {
  id: string;
  name: string;
  owner_name: string | null;
  member_count: number;
};

export type ActionState = { error?: string; ok?: boolean } | undefined;

// Keep in sync with the format check inside get_group_by_invite / join_group_by_invite (SQL).
const INVITE_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function isValidInviteCode(code: unknown): code is string {
  return typeof code === "string" && INVITE_RE.test(code);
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
  if (error) {
    console.error("get_group_by_invite failed", { code: error.code });
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as GroupInvite;
  return { ...row, member_count: Number(row.member_count) };
}

// Control characters (tab, CR, LF, ...) are stripped by URL parsers, so "/\t/evil.com"
// would turn into "//evil.com" in a browser.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/**
 * Only allow same-origin relative paths for post-login redirects. Query params can
 * arrive as arrays at runtime (`?next=a&next=b`), so the type is checked too.
 */
export function safeNext(next: unknown, fallback = "/dashboard") {
  if (
    typeof next !== "string" ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    CONTROL_CHARS_RE.test(next)
  ) {
    return fallback;
  }
  return next;
}
