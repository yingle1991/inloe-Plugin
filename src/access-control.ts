import type { ServerResponse } from 'node:http';

import type { Context } from '@deepseek-ai/cordis';

import type { SessionManager } from './auth';
import { iconLinkHtml } from './brand-icon';
import { requestOrigin, sendError, type HttpRequest } from './common/http';
import type { StoredInloeSettings } from './config';
import { detectProfile, type SettingsStore } from './store';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function loginPage(settings: StoredInloeSettings): string {
  const { login, sidebar } = settings;
  const logo = sidebar.logoUrl
    ? `<img class="logo" src="${escapeHtml(sidebar.logoUrl)}" alt="" />`
    : '<div class="logo fallback">I</div>';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
${iconLinkHtml(sidebar.logoUrl)}
<title>${escapeHtml(login.title)}</title>
<style>
:root{color-scheme:light dark;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f6f8;color:#0f1115}main{width:min(400px,calc(100vw - 32px));padding:36px 32px 28px;border:1px solid #e2e7f0;border-radius:16px;background:#fff;box-shadow:0 12px 40px #0f111514}img.logo{height:48px;width:auto;max-width:min(220px,100%);object-fit:contain}.fallback{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:#0f1115;color:#fff;font-size:26px;font-weight:700}h1{margin:24px 0 8px;font-size:24px;font-weight:700}p{margin:0 0 26px;color:#697386;font-size:14px;line-height:1.6}label{display:block;margin:16px 0 7px;font-size:13px;font-weight:600}input{width:100%;padding:10px 11px;border:1px solid #d7deea;border-radius:8px;background:#fff;color:#0f1115;font:inherit}input:focus{outline:2px solid #0f11152e;border-color:#0f1115}button{width:100%;margin-top:24px;padding:11px 0;border:0;border-radius:9px;background:#0f1115;color:#fff;font:inherit;font-size:14px;font-weight:600;cursor:pointer}button:disabled{opacity:.55;cursor:wait}.error{min-height:18px;margin:14px 0 -8px;color:#d13b55;font-size:13px}.foot{margin:18px 0 0;text-align:center;font-size:12px;color:#9aa4b2}@media(prefers-color-scheme:dark){body{background:#0f1115;color:#f5f6f8}main{background:#171a20;border-color:#2a2f37;box-shadow:0 12px 40px #00000066}.fallback{background:#f5f6f8;color:#0f1115}input{background:#12151a;border-color:#343a43;color:#f5f6f8}input:focus{outline:2px solid #f5f6f82e;border-color:#f5f6f8}button{background:#f5f6f8;color:#0f1115}p{color:#9aa4b2}.error{color:#f2708a}}
</style>
</head>
<body>
<main>
${logo}
<h1>${escapeHtml(login.title)}</h1>
<p>${escapeHtml(login.subtitle)}</p>
<form id="login">
<label for="username">用户名</label>
<input id="username" name="username" autocomplete="username" required autofocus />
<label for="password">密码</label>
<input id="password" name="password" type="password" autocomplete="current-password" required />
<div class="error" id="error" role="alert"></div>
<button id="submit" type="submit">登录并继续</button>
</form>
<div class="foot">由 Inloe 提供访问保护</div>
</main>
<script>
const form=document.getElementById('login');const error=document.getElementById('error');const button=document.getElementById('submit');form.addEventListener('submit',async(event)=>{event.preventDefault();error.textContent='';button.disabled=true;button.textContent='正在验证…';try{const response=await fetch('/inloe/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:form.username.value,password:form.password.value})});const result=await response.json();if(!response.ok)throw new Error(result.error||'登录失败');window.location.replace(result.data.redirectUrl)}catch(reason){error.textContent=reason instanceof Error?reason.message:'登录失败';button.disabled=false;button.textContent='登录并继续'}});
</script>
</body>
</html>`;
}

function serveLogin(
  req: HttpRequest,
  res: ServerResponse,
  settings: StoredInloeSettings
): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: http: https:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  });
  res.end(req.method === 'HEAD' ? undefined : loginPage(settings));
}

/**
 * 后端是否接管未登录的页面请求。desktop profile 下壳自己完成原生鉴权
 * （握手 + dsh-auth cookie），接管页面会让期望 303 的握手拿到登录页而启动崩溃，
 * 此时门由前端全屏遮罩承担。前端必须读这个结论，不能自行按协议猜测。
 */
export function pageGateEnabled(): boolean {
  return detectProfile() !== 'desktop';
}

export function installAccessControl(
  ctx: Context,
  store: SettingsStore,
  sessions: SessionManager
): void {
  const connection = ctx.connection;
  const originalAuthorizeIndex = connection.authorizeIndex.bind(connection);
  const originalRequestRejection = connection.requestRejection.bind(connection);
  const desktop = !pageGateEnabled();

  connection.authorizeIndex = (req, res) => {
    if (!store.current.login.enabled) return originalAuthorizeIndex(req, res);
    const nativeRejection = originalRequestRejection(req);
    if (nativeRejection === 403) {
      sendError(res, '请求主机不受信任', 403);
      return false;
    }
    if (!sessions.read(req)) {
      if (desktop) return originalAuthorizeIndex(req, res);
      if (req.method === 'GET' || req.method === 'HEAD') {
        serveLogin(req, res, store.current);
      } else {
        sendError(res, '需要登录', 401);
      }
      return false;
    }

    const url = new URL(req.url ?? '/', 'http://inloe.invalid');
    if (nativeRejection === undefined || url.searchParams.has('token')) {
      return originalAuthorizeIndex(req, res);
    }
    if (
      nativeRejection === 401 &&
      (req.method === 'GET' || req.method === 'HEAD') &&
      url.pathname === '/'
    ) {
      try {
        res.writeHead(303, {
          Location: connection.authenticatedUrl(requestOrigin(req)),
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        res.end();
        return false;
      } catch {
        sendError(res, '无法续期 DSH 会话', 400);
        return false;
      }
    }
    return originalAuthorizeIndex(req, res);
  };

  connection.requestRejection = (req) => {
    const nativeRejection = originalRequestRejection(req);
    if (nativeRejection === 403) return 403;
    if (store.current.login.enabled && !sessions.read(req)) return 401;
    return nativeRejection;
  };

  ctx.effect(
    () => () => {
      connection.authorizeIndex = originalAuthorizeIndex;
      connection.requestRejection = originalRequestRejection;
    },
    'inloe: access control'
  );
}
