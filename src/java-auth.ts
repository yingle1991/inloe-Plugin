import {
  GatewayError,
  loginResult,
  postJson,
  sessionResult,
  type GatewayLoginResult,
  type GatewaySessionResult,
  type LoginPayload,
  type SessionPayload,
} from './gateway';

/**
 * Inloe Java 认证服务（/api/auth/token/*）：账号密码只在 Java 校验，
 * 签发的用户令牌同时用于网关的工具、记忆与扩展包调用。
 */
export class JavaAuthClient {
  private readonly baseUrl: string;

  constructor(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new GatewayError('认证服务地址仅支持 HTTP 或 HTTPS', 500);
    }
    this.baseUrl = parsed.href.replace(/\/+$/, '');
  }

  login(username: string, password: string): Promise<GatewayLoginResult> {
    return postJson<LoginPayload>(
      this.baseUrl,
      '/api/auth/token/login',
      {
        method: 'POST',
        body: JSON.stringify({ username, password, app: 'inloe' }),
      },
      '认证服务'
    ).then(loginResult);
  }

  verify(token: string): Promise<GatewaySessionResult | undefined> {
    return postJson<SessionPayload>(
      this.baseUrl,
      '/api/auth/token/verify',
      { method: 'POST', body: JSON.stringify({ token }) },
      '认证服务'
    ).then(sessionResult);
  }

  logout(token: string): Promise<void> {
    return postJson(
      this.baseUrl,
      '/api/auth/token/logout',
      { method: 'POST', body: JSON.stringify({ token }) },
      '认证服务'
    ).then(() => undefined);
  }
}
