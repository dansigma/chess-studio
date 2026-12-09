// SIG-1741: same-origin gate for the account export/delete endpoints.
//
// Browsers always send `Origin` on POST requests, so requiring it and
// matching it against the request URL's own origin stops cross-site
// form/fetch posts from driving these endpoints with the victim's cookies
// (the auth cookie is SameSite=Lax, which already blocks cross-site POST
// cookies in modern browsers; this is defense in depth, and it is the only
// CSRF layer for OAuth-only account deletion, whose confirmation text is
// knowable without any secret).
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    return false;
  }
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
