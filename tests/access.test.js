import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, mock, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { onRequest } from "../functions/p/_middleware.js";

const issuer = "https://craigmulligan.cloudflareaccess.com";
const audience = "3449fecec25a2b6c0904b411c59f4bf7e14fd717cf123e3b28b81cd8c32f5e65";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256" };
const now = Math.floor(Date.now() / 1000);

mock.method(globalThis, "fetch", async (url) => {
  assert.equal(String(url), `${issuer}/cdn-cgi/access/certs`);
  return Response.json({ keys: [jwk] });
});
after(() => mock.restoreAll());

async function sign(overrides = {}, key = privateKey) {
  return new SignJWT({
    iss: issuer,
    aud: [audience],
    sub: "test-user",
    exp: now + 3600,
    ...overrides,
  }).setProtectedHeader({ alg: "RS256", kid: jwk.kid }).sign(key);
}

async function request(token, url = "https://website-4gi.pages.dev/p/") {
  let served = false;
  const response = await onRequest({
    request: new Request(url, {
      headers: token ? { "Cf-Access-Jwt-Assertion": token } : {},
    }),
    next: async () => {
      served = true;
      return new Response("Craig's apps", {
        headers: { "Content-Type": "text/html" },
      });
    },
  });
  return { response, served };
}

async function assertDenied(token, url) {
  const { response, served } = await request(token, url);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(served, false);
}

test("denies missing tokens on production, Pages, and preview hostnames", async () => {
  for (const host of [
    "craigmulligan.com",
    "website-4gi.pages.dev",
    "preview.website-4gi.pages.dev",
  ]) {
    for (const path of ["/p", "/p/", "/p/habits/", "/p/habits/app.js", "/p/api/habits"]) {
      await assertDenied(undefined, `https://${host}${path}`);
    }
  }
});

test("denies malformed tokens", async () => {
  await assertDenied("not-a-jwt");
});

test("denies access when signing keys cannot be retrieved", async () => {
  const unavailable = mock.method(globalThis, "fetch", async () => {
    throw new Error("Signing keys unavailable");
  });
  try {
    await assertDenied(await sign());
  } finally {
    unavailable.mock.restore();
  }
});

test("serves the original response for a valid Access token", async () => {
  const { response, served } = await request(await sign());
  assert.equal(served, true);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/html");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(await response.text(), "Craig's apps");
});

test("denies expired and not-yet-valid tokens", async () => {
  await assertDenied(await sign({ exp: now - 60 }));
  await assertDenied(await sign({ nbf: now + 3600 }));
});

test("denies incorrect or missing issuer, audience, and expiration", async () => {
  for (const claims of [
    { iss: "https://other.cloudflareaccess.com" },
    { aud: ["another-app"] },
    { iss: undefined },
    { aud: undefined },
    { exp: undefined },
  ]) {
    await assertDenied(await sign(claims));
  }
});

test("denies forged signatures", async () => {
  const attacker = await generateKeyPair("RS256");
  await assertDenied(await sign({}, attacker.privateKey));
});

test("invokes Functions only for protected paths, with no exclusions", async () => {
  const routes = JSON.parse(await readFile(new URL("../static/_routes.json", import.meta.url)));
  assert.deepEqual(routes, { version: 1, include: ["/p", "/p/*"], exclude: [] });
});
