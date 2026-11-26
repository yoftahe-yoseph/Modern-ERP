import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json';

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  issuer: string;
  audience: string;
  issuedAt: number;
  authTime: number;
  expiresAt: number;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const CLOCK_SKEW_SECONDS = 300;
const MAX_FIREBASE_TOKEN_TTL_SECONDS = 7200;

let certCache: CertCache | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }
  const response = await fetch(GOOGLE_CERTS_URL, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error('Unable to retrieve Firebase token signing certificates.');
  }
  const cacheControl = response.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/.exec(cacheControl);
  const ttlSeconds = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 300;
  const certs = (await response.json()) as Record<string, string>;
  certCache = {
    certs,
    expiresAtMs: now + Math.max(60, ttlSeconds) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

export interface VerifyTokenOptions {
  /** Optional cert override strictly for deterministic unit testing with ephemeral test RSA keys. */
  testCertsOverride?: Record<string, string>;
  /** Optional clock override strictly for deterministic unit testing. */
  nowSecondsOverride?: number;
}

/**
 * Cryptographically verifies a Firebase RS256 ID token on the server without requiring
 * Firebase Admin SDK IAM credentials. Enforces RS256 alg, kid lookup, RSA-SHA256 signature,
 * issuer, audience, safe subject ID, issued-at, auth-time, max lifetime, and expiry.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
  options?: VerifyTokenOptions
): Promise<VerifiedFirebaseToken> {
  if (!idToken || idToken.length > 8192) {
    throw new Error('Malformed bearer token.');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new Error('Malformed bearer token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  try {
    header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  } catch {
    throw new Error('Malformed token header.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
    throw new Error('Unsupported token signature algorithm.');
  }

  const certs = options?.testCertsOverride ?? (await getGooglePublicCerts());
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown signing key identifier.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const sigNormalized = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigPadded = sigNormalized.padEnd(Math.ceil(sigNormalized.length / 4) * 4, '=');
  const signatureBuffer = Buffer.from(sigPadded, 'base64');

  const signatureValid = verifier.verify(certPem, signatureBuffer);
  if (!signatureValid) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new Error('Malformed token payload.');
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = options?.nowSecondsOverride ?? Math.floor(Date.now() / 1000);

  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (typeof payload.sub !== 'string' || !SAFE_UID_REGEX.test(payload.sub)) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new Error('Invalid token issued-at timestamp.');
  }
  if (
    typeof payload.auth_time === 'number' &&
    (!Number.isFinite(payload.auth_time) || payload.auth_time > nowSec + CLOCK_SKEW_SECONDS)
  ) {
    throw new Error('Invalid token auth_time timestamp.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new Error('Authentication token has expired.');
  }
  if (payload.exp - payload.iat > MAX_FIREBASE_TOKEN_TTL_SECONDS) {
    throw new Error('Token lifetime exceeds maximum allowed duration.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    issuer: payload.iss,
    audience: payload.aud,
    issuedAt: payload.iat,
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : payload.iat,
    expiresAt: payload.exp,
  };
}

// Bounded sliding-window in-memory rate limiter for sensitive ERP API routes
interface RateBucket {
  count: number;
  resetAtMs: number;
}

const MAX_RATE_BUCKETS = 5000;
const rateBuckets = new Map<string, RateBucket>();

function pruneExpiredBuckets(now: number): void {
  for (const [bucketKey, bucket] of rateBuckets.entries()) {
    if (now > bucket.resetAtMs) {
      rateBuckets.delete(bucketKey);
    }
  }
  // Hard cap fallback to protect against high-cardinality flood DoS
  if (rateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey !== undefined) {
      rateBuckets.delete(oldestKey);
    }
  }
}

export function sanitizeRateKey(rawIp: string | null): string {
  const first = rawIp?.split(',')[0]?.trim() || 'unknown';
  return first.replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 64) || 'unknown';
}

export function checkRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || now > existing.resetAtMs) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      pruneExpiredBuckets(now);
    }
    rateBuckets.set(key, { count: 1, resetAtMs: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, retryAfterSeconds: 0 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, remaining: maxRequests - existing.count, retryAfterSeconds: 0 };
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}
