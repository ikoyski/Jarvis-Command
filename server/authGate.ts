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
:root{color-scheme:dark;--bg:#060a12;--panel:rgba(10,18,33,.82);--line:rgba(56,189,248,.22);--cyan:#38bdf8;--text:#f1f5f9;--muted:#94a3b8}
*{box-sizing:border-box}
html{min-height:100%;background:var(--bg)}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;overflow:hidden;padding:24px;background:radial-gradient(ellipse at 50% 42%,rgba(14,116,144,.16),transparent 48%),radial-gradient(ellipse at 12% 12%,rgba(37,99,235,.12),transparent 38%),linear-gradient(145deg,#060a12 0%,#0a1324 52%,#050914 100%);color:var(--text);font:15px/1.5 "Plus Jakarta Sans",Inter,ui-sans-serif,system-ui,sans-serif}
body:before,body:after{content:"";position:fixed;inset:-35%;pointer-events:none;z-index:0}
body:before{background:repeating-linear-gradient(0deg,transparent 0 47px,rgba(56,189,248,.045) 48px),repeating-linear-gradient(90deg,transparent 0 47px,rgba(56,189,248,.045) 48px);mask-image:radial-gradient(ellipse at center,#000 10%,transparent 68%);animation:grid-drift 34s linear infinite}
body:after{inset:auto;width:min(70vw,720px);aspect-ratio:1;border:1px solid rgba(56,189,248,.12);border-radius:50%;box-shadow:0 0 0 48px rgba(56,189,248,.025),0 0 0 96px rgba(56,189,248,.018),0 0 100px rgba(14,165,233,.08);animation:orbit 42s linear infinite}
.ambient{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:0}
.ambient i{position:absolute;display:block;width:3px;height:3px;border-radius:50%;background:#7dd3fc;box-shadow:0 0 12px 2px rgba(56,189,248,.6);opacity:.5;animation:float 12s ease-in-out infinite}
.ambient i:nth-child(1){left:12%;top:22%;animation-delay:-2s}.ambient i:nth-child(2){left:82%;top:18%;animation-delay:-7s}.ambient i:nth-child(3){left:72%;top:78%;animation-delay:-4s}.ambient i:nth-child(4){left:22%;top:82%;animation-delay:-9s}.ambient i:nth-child(5){left:50%;top:12%;animation-delay:-5s}
main{position:relative;z-index:1;width:min(100%,440px);padding:clamp(30px,5vw,48px);border:1px solid var(--line);border-radius:24px;background:linear-gradient(145deg,rgba(15,27,47,.92),var(--panel));box-shadow:0 30px 100px rgba(0,0,0,.58),inset 0 1px rgba(255,255,255,.055),0 0 70px rgba(14,165,233,.075);backdrop-filter:blur(24px);animation:card-enter .8s cubic-bezier(.2,.8,.2,1) both}
main:before{content:"";position:absolute;left:12%;right:12%;top:-1px;height:1px;background:linear-gradient(90deg,transparent,rgba(125,211,252,.9),transparent);box-shadow:0 0 18px rgba(56,189,248,.55)}
.brand{display:flex;align-items:center;gap:15px;margin-bottom:34px}
.emblem{display:grid;place-items:center;width:54px;height:54px;flex:0 0 auto;border:1px solid rgba(56,189,248,.42);border-radius:17px;background:linear-gradient(145deg,rgba(14,165,233,.2),rgba(30,64,175,.12));box-shadow:inset 0 0 22px rgba(56,189,248,.1),0 0 28px rgba(14,165,233,.12)}
.emblem svg{width:32px;height:32px;filter:drop-shadow(0 0 7px rgba(56,189,248,.8))}
.eyebrow{margin:0 0 3px;color:#7dd3fc;font-size:10px;font-weight:800;letter-spacing:.24em;text-transform:uppercase}
h1{margin:0;font-size:clamp(24px,5vw,30px);line-height:1.15;letter-spacing:-.045em;font-weight:750}
.intro{margin:0 0 28px;color:#a8b8cc;font-size:14px}
.status{display:flex;align-items:center;gap:8px;margin:0 0 24px;color:#7dd3fc;font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
.status:before{content:"";width:7px;height:7px;border-radius:50%;background:#34d399;box-shadow:0 0 12px #34d399;animation:pulse 2s ease-in-out infinite}
label{display:block;margin:0 0 9px;color:#cbd5e1;font-size:12px;font-weight:700;letter-spacing:.04em}
.field{position:relative}
input{width:100%;height:54px;padding:0 16px;border:1px solid rgba(100,116,139,.48);border-radius:12px;outline:none;background:rgba(3,9,20,.72);color:#f8fafc;font:inherit;transition:border-color .2s,box-shadow .2s,background .2s}
input::placeholder{color:#64748b}
input:hover{border-color:rgba(56,189,248,.48)}
input:focus{border-color:var(--cyan);background:rgba(5,14,28,.96);box-shadow:0 0 0 4px rgba(56,189,248,.12),0 0 24px rgba(14,165,233,.1)}
button{position:relative;width:100%;min-height:54px;margin-top:18px;overflow:hidden;border:1px solid rgba(125,211,252,.48);border-radius:12px;background:linear-gradient(110deg,#0284c7,#0ea5e9 48%,#2563eb);color:#f8fafc;font:inherit;font-size:14px;font-weight:800;letter-spacing:.04em;cursor:pointer;box-shadow:0 10px 28px rgba(2,132,199,.25),inset 0 1px rgba(255,255,255,.22);transition:transform .2s,filter .2s,box-shadow .2s}
button:before{content:"";position:absolute;inset:0;transform:translateX(-120%);background:linear-gradient(100deg,transparent,rgba(255,255,255,.24),transparent);transition:transform .65s}
button:hover{transform:translateY(-2px);filter:brightness(1.12);box-shadow:0 14px 34px rgba(2,132,199,.34),inset 0 1px rgba(255,255,255,.24)}
button:hover:before{transform:translateX(120%)}
button:active{transform:translateY(0)}
button:disabled{opacity:.65;cursor:wait;transform:none}
#error{min-height:22px;margin:14px 0 0;color:#fda4af;font-size:12px}
.footer{margin:20px 0 0;color:#64748b;font-size:10px;letter-spacing:.08em;text-align:center;text-transform:uppercase}
@keyframes card-enter{from{opacity:0;transform:translateY(22px) scale(.985);filter:blur(8px)}to{opacity:1;transform:translateY(0) scale(1);filter:blur(0)}}
@keyframes grid-drift{to{transform:translate3d(48px,48px,0)}}
@keyframes orbit{to{transform:rotate(360deg)}}
@keyframes float{0%,100%{transform:translate3d(0,0,0);opacity:.25}50%{transform:translate3d(14px,-22px,0);opacity:.8}}
@keyframes pulse{0%,100%{opacity:.55;box-shadow:0 0 6px #34d399}50%{opacity:1;box-shadow:0 0 15px #34d399}}
@media(max-width:520px){body{padding:18px}main{border-radius:20px}.brand{margin-bottom:28px}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
</style>
</head>
<body><div class="ambient" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><main>
<div class="brand"><div class="emblem" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M20 3.5 34.3 11.7v16.6L20 36.5 5.7 28.3V11.7L20 3.5Z" stroke="#7dd3fc" stroke-width="1.4"/><circle cx="20" cy="20" r="9.2" stroke="#38bdf8" stroke-width="1.5"/><circle cx="20" cy="20" r="3.4" fill="#7dd3fc"/><path d="M20 7v4m0 18v4M7 20h4m18 0h4" stroke="#38bdf8" stroke-width="1.5" stroke-linecap="round"/></svg></div><div><p class="eyebrow">Personal command interface</p><h1>Jarvis Command</h1></div></div>
<p class="status">Secure session gateway</p><p class="intro">Welcome back. Authenticate to access your command environment.</p>
<form id="login"><label for="password">Application password</label><div class="field"><input id="password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required autofocus></div>
<button type="submit">Authenticate <span aria-hidden="true">→</span></button><p id="error" role="alert" aria-live="polite"></p></form><p class="footer">Encrypted session · Authorized access only</p></main>
<script>
document.getElementById('login').addEventListener('submit',async(e)=>{e.preventDefault();const button=e.target.querySelector('button');const error=document.getElementById('error');button.disabled=true;error.textContent='';
try{const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('password').value})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Sign-in failed.');window.location.replace('/');}
catch(err){error.textContent=err.message||'Sign-in failed.';button.disabled=false;document.getElementById('password').select();}});
</script></body></html>`;
  }
}
