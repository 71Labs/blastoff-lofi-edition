/** Puts the Thaw's content policy on its page, with a fresh nonce that Next gives its own scripts. */
import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { thawPolicy } from "@/server/thaw-policy";

export function proxy(request: NextRequest) {
  const policy = thawPolicy(randomBytes(16).toString("base64"), process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-content-type-options", "nosniff");
  return response;
}

export const config = { matcher: "/thaw" };
