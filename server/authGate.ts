import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
export const SESSION_COOKIE_NAME = 'jarvis.sid';
export const SESSION_MAX_AGE_SECONDS = 43200; // 12 hours

interface LoginAttemptRecord {
  count: number;
  windowStartedAt: number;
  blockedUntil: number;
}

export class AppAuthGate {
  readonly enabled: boolean;
  readonly secureCookies: boolean;
  readonly sameSiteNoneCookies: boolean;
  private readonly passwordHash: string;
  private readonly sessionSecret: string;
  private readonly authenticatedSessions = new Set<string>();
  private readonly loginAttempts = new Map<string, LoginAttemptRecord>();

  constructor() {
    this.passwordHash = process.env.JARVIS_APP_PASSWORD_HASH?.trim().toLowerCase() || '';
    if (this.passwordHash && !/^[a-f0-9]{64}$/.test(this.passwordHash)) {
      throw new Error('JARVIS_APP_PASSWORD_HASH must be a 64-character hexadecimal SHA-256 hash.');
    }
    if (process.env.NODE_ENV === 'production' && !this.passwordHash) {
      throw new Error(
        'JARVIS_APP_PASSWORD_HASH is required in production. See README.md for setup instructions.'
      );
    }
    this.enabled = Boolean(this.passwordHash);

    const configuredSecret = process.env.JARVIS_SESSION_SECRET?.trim();
    if (process.env.NODE_ENV === 'production' && (!configuredSecret || configuredSecret.length < 32)) {
      throw new Error('JARVIS_SESSION_SECRET must contain at least 32 characters in production.');
    }
    if (configuredSecret) {
      this.sessionSecret = configuredSecret;
    } else {
      this.sessionSecret = crypto.randomBytes(32).toString('base64url');
      console.warn('JARVIS_SESSION_SECRET is not configured; browser sessions will reset on restart.');
    }

    const configuredCookieSecure = process.env.JARVIS_COOKIE_SECURE?.trim().toLowerCase();
    if (
      configuredCookieSecure !== undefined &&
      configuredCookieSecure !== 'true' &&
      configuredCookieSecure !== 'false'
    ) {
      throw new Error('JARVIS_COOKIE_SECURE must be true or false.');
    }
    const publicUrl =
      process.env.JARVIS_PUBLIC_URL?.trim() ||
      process.env.APP_URL?.trim() ||
      (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:' + (process.env.PORT || '3000'));
    const publicUrlIsHttps = publicUrl.toLowerCase().startsWith('https://');
    if (publicUrlIsHttps && configuredCookieSecure === 'false') {
      throw new Error('JARVIS_COOKIE_SECURE cannot be false when JARVIS_PUBLIC_URL uses HTTPS.');
    }
    if (publicUrl && !publicUrlIsHttps && configuredCookieSecure === 'true') {
      throw new Error(
        'JARVIS_COOKIE_SECURE cannot be true when JARVIS_PUBLIC_URL uses HTTP; browsers will not send Secure cookies over HTTP.'
      );
    }
    this.secureCookies =
      configuredCookieSecure === 'true' || (!configuredCookieSecure && publicUrlIsHttps);
    this.sameSiteNoneCookies = this.secureCookies;
  }

  verifyPassword(password: unknown): boolean {
    if (!this.enabled || typeof password !== 'string' || password.length === 0 || password.length > 1024) {
      return false;
    }
    const candidate = crypto.createHash('sha256').update(password, 'utf8').digest();
    const expected = Buffer.from(this.passwordHash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  }

  markAuthenticated(sessionId: string): void {
    this.authenticatedSessions.add(sessionId);
  }

  isSessionAuthenticated(sessionId: string | undefined): boolean {
    if (!this.enabled) return true;
    return Boolean(sessionId && this.authenticatedSessions.has(sessionId));
  }

  revokeSession(sessionId: string): void {
    this.authenticatedSessions.delete(sessionId);
  }

  private getClientKey(req: Request): string {
    return req.ip || req.socket.remoteAddress || 'unknown';
  }

  checkLoginRateLimit(req: Request): { allowed: boolean; retryAfterSeconds: number } {
    const key = this.getClientKey(req);
    const now = Date.now();
    const current = this.loginAttempts.get(key);
    if (!current || now - current.windowStartedAt >= LOGIN_WINDOW_MS) {
      this.loginAttempts.set(key, { count: 0, windowStartedAt: now, blockedUntil: 0 });
    }
    const attempt = this.loginAttempts.get(key)!;
    if (attempt.blockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((attempt.blockedUntil - now) / 1000) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailedLogin(req: Request): void {
    const key = this.getClientKey(req);
    const now = Date.now();
    const attempt = this.loginAttempts.get(key) || { count: 0, windowStartedAt: now, blockedUntil: 0 };
    attempt.count += 1;
    if (attempt.count >= MAX_LOGIN_ATTEMPTS) {
      attempt.blockedUntil = now + LOGIN_WINDOW_MS;
      attempt.count = 0;
      attempt.windowStartedAt = now;
    }
    this.loginAttempts.set(key, attempt);
  }

  clearLoginAttempts(req: Request): void {
    this.loginAttempts.delete(this.getClientKey(req));
  }

  private signSessionId(sessionId: string): string {
    return crypto.createHmac('sha256', this.sessionSecret).update(sessionId).digest('base64url');
  }

  setSessionCookie(res: Response, sessionId: string): void {
    const parts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId + '.' + this.signSessionId(sessionId))}`,
      'Path=/',
      'HttpOnly',
      this.sameSiteNoneCookies ? 'SameSite=None' : 'SameSite=Lax',
      `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ];
    if (this.secureCookies) {
      parts.push('Secure');
      parts.push('Partitioned');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  clearSessionCookie(res: Response): void {
    const parts = [
      `${SESSION_COOKIE_NAME}=`,
      'Path=/',
      'HttpOnly',
      this.sameSiteNoneCookies ? 'SameSite=None' : 'SameSite=Lax',
      'Max-Age=0',
    ];
    if (this.secureCookies) {
      parts.push('Secure');
      parts.push('Partitioned');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  getSessionId(req: Request): string | undefined {
    const cookieHeader = req.headers.cookie || '';
    const cookie = cookieHeader
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
    if (!cookie) return undefined;

    let value = '';
    try {
      value = decodeURIComponent(cookie.slice(SESSION_COOKIE_NAME.length + 1));
    } catch {
      return undefined;
    }
    const separator = value.lastIndexOf('.');
    if (separator <= 0) return undefined;

    const sessionId = value.slice(0, separator);
    const suppliedSignature = value.slice(separator + 1);
    const expectedSignature = this.signSessionId(sessionId);
    const supplied = Buffer.from(suppliedSignature);
    const expected = Buffer.from(expectedSignature);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      return undefined;
    }
    return sessionId;
  }

  isSameOriginMutation(req: Request): boolean {
    const origin = req.get('origin');
    if (!origin) return true;
    const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    if (!expectedHost) return false;
    try {
      return new URL(origin).host === expectedHost;
    } catch {
      return false;
    }
  }

  renderLoginPage(): string {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jarvis Command — Sign in</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090e18;color:#e5e7eb;font:15px system-ui,sans-serif}
main{width:min(92vw,390px);padding:32px;border:1px solid #293548;border-radius:16px;background:#111a29;box-shadow:0 24px 70px #0006}
h1{margin:0 0 8px;font-size:24px}p{color:#9ca3af;line-height:1.5}label{display:block;margin:24px 0 8px;font-size:13px}
input{width:100%;padding:12px;border:1px solid #46556c;border-radius:8px;background:#0b1220;color:#fff;font:inherit}
button{width:100%;margin-top:16px;padding:12px;border:0;border-radius:8px;background:#38bdf8;color:#082032;font-weight:700;cursor:pointer}
#error{min-height:20px;color:#f87171;font-size:13px}
</style>
</head>
<body><main><h1>Jarvis Command</h1><p>Enter the application password to continue.</p>
<form id="login"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Sign in</button><p id="error" role="alert"></p></form></main>
<script>
document.getElementById('login').addEventListener('submit',async(e)=>{e.preventDefault();const button=e.target.querySelector('button');const error=document.getElementById('error');button.disabled=true;error.textContent='';
try{const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('password').value})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Sign-in failed.');window.location.replace('/');}
catch(err){error.textContent=err.message||'Sign-in failed.';button.disabled=false;document.getElementById('password').select();}});
</script></body></html>`;
  }
}
