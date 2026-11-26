import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimit,
  extractBearerToken,
  sanitizeRateKey,
  verifyFirebaseIdToken,
} from '@/lib/server/auth-guard';

export async function POST(req: NextRequest) {
  const clientIp = sanitizeRateKey(req.headers.get('x-forwarded-for'));
  const rate = checkRateLimit(`auth-verify:${clientIp}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many authentication verification requests. Retry shortly.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }

  const token = extractBearerToken(req.headers.get('authorization'));
  if (!token) {
    return NextResponse.json(
      { verified: false, error: 'Missing Authorization Bearer token.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified) {
      return NextResponse.json(
        {
          verified: false,
          emailVerified: false,
          error: 'Verified email identity is required for ERP access.',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        verified: true,
        uid: verified.uid,
        email: verified.email,
        emailVerified: verified.emailVerified,
        name: verified.name ?? null,
        expiresAt: verified.expiresAt,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        verified: false,
        error: error instanceof Error ? error.message : 'Token verification failed.',
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
