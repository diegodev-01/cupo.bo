import { updateSession } from "@/lib/backend/proxy";
import { type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - images - .svg, .png, .jpg, .jpeg, .gif, .webp
     * - PWA files the browser fetches without cookies: sw.js, manifest.webmanifest and the
     *   generated icon routes (icon/<size>, icon-maskable, icon-badge, apple-icon) and the social image routes
     *   (opengraph-image, twitter-image) that crawlers fetch without cookies
     * Feel free to modify this pattern to include more paths.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$|sw\\.js$|manifest\\.webmanifest$|icon/|icon-maskable$|icon-badge$|apple-icon$|opengraph-image$|twitter-image$).*)",
  ],
};
