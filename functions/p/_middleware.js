import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "https://craigmulligan.cloudflareaccess.com";
const audience = "3449fecec25a2b6c0904b411c59f4bf7e14fd717cf123e3b28b81cd8c32f5e65";
const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));

export async function onRequest({ request, data, next }) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");

  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    if (typeof payload.sub !== "string" || !payload.sub.trim()) throw new Error("Missing user identity.");
    // Only this verified subject can identify the owner in downstream handlers.
    data.accessUserId = payload.sub;
  } catch {
    // Fail closed, including when signing keys cannot be retrieved.
    return new Response("Forbidden", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const upstream = await next();
  const response = new Response(upstream.body, upstream);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
