import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Context } from '@deepseek-ai/cordis';

export type HttpRequest = IncomingMessage | Request;

export function requestHeader(
  req: HttpRequest,
  name: string
): string | undefined {
  if (req.headers instanceof Headers) {
    return req.headers.get(name) ?? undefined;
  }
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export class HttpError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}

export function sendJson(
  res: ServerResponse,
  data: unknown,
  status = 200
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

export function sendError(
  res: ServerResponse,
  message: string,
  status = 500
): void {
  sendJson(res, { success: false, error: message }, status);
}

export function parseJsonBody<T>(
  req: IncomingMessage,
  maxBytes = 64 * 1024
): Promise<T> {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer | string) => {
      size += Buffer.byteLength(chunk);
      if (size > maxBytes) {
        tooLarge = true;
        body = '';
      } else if (!tooLarge) {
        body += chunk.toString();
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new HttpError('请求体过大', 413));
        return;
      }
      if (!body.trim()) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(body) as T);
      } catch {
        reject(new HttpError('JSON 格式无效', 400));
      }
    });
    req.on('error', reject);
  });
}

export function readRawBody(
  req: IncomingMessage,
  maxBytes = 30 * 1024 * 1024
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(buffer);
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new HttpError('请求体过大', 413));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

export function assertSameOrigin(req: IncomingMessage): void {
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError('拒绝跨站请求', 403);
  }
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    if (new URL(origin).host !== req.headers.host) {
      throw new HttpError('请求来源与主机不匹配', 403);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('请求来源无效', 403);
  }
}

export function requestOrigin(req: HttpRequest): string {
  const host = requestHeader(req, 'host');
  if (!host) throw new HttpError('缺少 Host 请求头', 400);
  const origin = requestHeader(req, 'origin');
  if (origin) {
    const parsed = new URL(origin);
    if (parsed.host === host && ['http:', 'https:'].includes(parsed.protocol)) {
      return `${parsed.origin}/`;
    }
  }
  return `http://${host}/`;
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface RouteOptions {
  path: string;
  method: HttpMethod | HttpMethod[];
  handler: (
    req: IncomingMessage,
    res: ServerResponse
  ) => Promise<unknown> | unknown;
}

export function defineRoute(ctx: Context, options: RouteOptions): void {
  const allowedMethods = Array.isArray(options.method)
    ? options.method
    : [options.method];
  ctx.webServer.register({
    kind: 'exact',
    path: options.path,
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      if (!req.method || !allowedMethods.includes(req.method as HttpMethod)) {
        res.setHeader('Allow', allowedMethods.join(', '));
        sendError(res, '请求方法不允许', 405);
        return;
      }
      try {
        const result = await options.handler(req, res);
        if (!res.writableEnded && result !== undefined) {
          sendJson(res, { success: true, data: result });
        }
      } catch (error) {
        if (res.writableEnded || res.headersSent) return;
        const status = error instanceof HttpError ? error.status : 500;
        const message = error instanceof Error ? error.message : String(error);
        if (status === 500) console.error('[Inloe]', error);
        sendError(res, message, status);
      }
    },
  });
}
