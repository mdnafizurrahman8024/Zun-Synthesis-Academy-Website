"""Security headers and request limits for every response (plain ASGI, no extra packages).

Hosts are listed once here. Add a host only when a page really loads something from it.
"""

from __future__ import annotations

import json
import time

SUPABASE = "https://beqynrzrrmsklldivodc.supabase.co"
PRANIMEDIX_DB = "https://gilwajqvcbtzfzrcweug.supabase.co"  # published PraniMedix posts, read only

CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'self'",
        # The pages still use inline scripts and the Tailwind browser build, so 'unsafe-inline' stays for now.
        "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://www.youtube.com https://s.ytimg.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
        "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: https:",
        f"connect-src 'self' data: blob: {SUPABASE} {SUPABASE.replace('https', 'wss')} {PRANIMEDIX_DB} "
        "https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
        "frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://drive.google.com",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ]
)

SECURITY_HEADERS = {
    "content-security-policy": CONTENT_SECURITY_POLICY,
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "cross-origin-opener-policy": "same-origin-allow-popups",
}

# path -> (requests, seconds) for one address. Kept in memory, so each server instance counts for itself.
RATE_LIMITS = {
    "/api/admin/login": (8, 600),
    "/api/students/login": (12, 600),
    "/api/students/register": (6, 3600),
    "/api/contact": (10, 600),
    "/api/review-alert": (60, 600),
    "/api/review-translation": (40, 600),
    "/api/analytics/track": (120, 600),
}
LIMITED_GETS = {"/api/review-translation"}  # each new answer costs a call to Google
PRIVATE_PREFIXES = ("/admin", "/api/")


class HttpGuard:
    def __init__(self, app, limits=None, clock=time.monotonic):
        self.app = app
        self.limits = RATE_LIMITS if limits is None else limits
        self.clock = clock
        self.hits: dict[tuple[str, str], list[float]] = {}

    def _retry_after(self, path: str, address: str) -> int:
        """Seconds to wait, or 0 when the request may go on."""
        allowed, window = self.limits[path]
        now = self.clock()
        if len(self.hits) > 5000:  # forget addresses that have gone quiet
            longest = max(seconds for _, seconds in self.limits.values())
            self.hits = {key: stamps for key, stamps in self.hits.items() if stamps and now - stamps[-1] < longest}
        recent = [stamp for stamp in self.hits.get((path, address), []) if now - stamp < window]
        if len(recent) >= allowed:
            self.hits[(path, address)] = recent
            return max(1, int(window - (now - recent[0])))
        recent.append(now)
        self.hits[(path, address)] = recent
        return 0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "").rstrip("/") or "/"

        async def guarded_send(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                present = {name.lower() for name, _ in headers}
                extra = dict(SECURITY_HEADERS)
                if path.startswith(PRIVATE_PREFIXES):
                    extra["x-robots-tag"] = "noindex, nofollow"
                    if path.startswith("/api/"):
                        extra["cache-control"] = "no-store"
                headers += [(k.encode(), v.encode()) for k, v in extra.items() if k.encode() not in present]
                message = {**message, "headers": headers}
            await send(message)

        if path in self.limits and (scope.get("method") == "POST" or path in LIMITED_GETS):
            wait = self._retry_after(path, _client_address(scope))
            if wait:
                body = json.dumps({"detail": "Too many attempts. Please try again later."}).encode()
                await guarded_send({
                    "type": "http.response.start",
                    "status": 429,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), (b"retry-after", str(wait).encode())],
                })
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, guarded_send)


def _client_address(scope) -> str:
    # Vercel sets x-forwarded-for itself and drops whatever the visitor sent.
    for name, value in scope.get("headers") or []:
        if name.lower() == b"x-forwarded-for":
            first = value.decode("latin-1").split(",")[0].strip()
            if first:
                return first
    client = scope.get("client")
    return client[0] if client else "unknown"
