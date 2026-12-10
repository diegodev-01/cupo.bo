import "server-only";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const SIGNED_URL_TTL_SECONDS = 3600;

/**
 * One batched call that signs many objects of a private bucket (1 hour). Missing or
 * unreadable objects are left out of the map. With `download`, the URL makes the browser
 * save the file under that name. URLs are credentials: they are never logged.
 */
export async function signUrls(
  supabase: Supabase,
  bucket: string,
  paths: Array<string | null | undefined>,
  options?: { download?: string | boolean },
): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => !!p))];
  const urls = new Map<string, string>();
  if (unique.length === 0) return urls;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrls(unique, SIGNED_URL_TTL_SECONDS, options);
  if (error) {
    console.error("storage: createSignedUrls failed", {
      bucket,
      message: error.message,
    });
    return urls;
  }
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  }
  return urls;
}
