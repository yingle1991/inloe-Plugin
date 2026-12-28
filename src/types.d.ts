import type { IncomingMessage, ServerResponse } from 'node:http';

import type { HttpRequest } from './common/http';

export interface RouteHandlerOptions {
  kind: 'exact' | 'prefix';
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

export type WebFallback =
  | RouteHandlerOptions['handler']
  | { resource?: unknown };

export interface WebServerService {
  register(options: RouteHandlerOptions): () => void;
  registerFallback(fallback: WebFallback): () => void;
  renderIndex?(html: string, peer: unknown): string;
  exact?: Map<string, RouteHandlerOptions>;
  prefixes?: Map<string, RouteHandlerOptions>;
  fallback?: WebFallback;
}

export interface PeerLike {
  id?: string;
  principal?: unknown;
  interactions?: string;
  signal?: AbortSignal;
  dispose?: () => unknown;
}

export interface ConnectionService {
  requestRejection(req: HttpRequest): number | undefined;
  authorizeIndex(req: HttpRequest, res: ServerResponse): boolean;
  authenticatedUrl(baseUrl: string): string;
  admit?(req: IncomingMessage): unknown;
  admitConnection?(req: IncomingMessage): unknown;
  createPeer?(options: unknown): PeerLike;
  browserPeer?: PeerLike;
  fetchRoutes?: Map<string, { methods?: ReadonlySet<string> }>;
}

export interface SystemPromptService {
  section(section: {
    name: string;
    order: number;
    text: string | ((context: unknown) => string);
    interpolate?: boolean;
    complete?: boolean;
  }): () => void;
}

/** DSH LLM 服务的结构化子集（自动记忆汇总调用）。 */
export interface LlmStreamChunk {
  type: string;
  index?: number;
  text?: string;
  block?: { type?: string; text?: string };
  reason?: { kind?: string };
}

export interface LlmModelInfo {
  reasoning?: { efforts?: Array<{ id?: string }> };
}

export interface LlmPreparedCall {
  config: {
    provider: string;
    model: string;
    maxTokens?: number;
    reasoningEffort?: string;
    [key: string]: unknown;
  };
  stream(options: Record<string, unknown>): AsyncIterable<LlmStreamChunk>;
}

export interface LlmService {
  prepareCall(
    config: { provider: string; model: string; maxTokens?: number },
    signal?: AbortSignal,
    configure?: (
      controls: Record<string, unknown>,
      model: LlmModelInfo
    ) => Record<string, unknown> | undefined
  ): Promise<LlmPreparedCall>;
}

/** DSH 布局服务的结构化子集（左下角菜单打开面板）。 */
export interface LayoutService {
  selectPanel(panelId: string | null): void;
}

/** DSH 客户端插槽服务的结构化子集（左侧栏/主区注入）。 */
export interface SlotsService {
  inject(slot: string, register: () => unknown): void;
  register<Props>(
    options: {
      name: string;
      id?: string;
      key?: string;
      order?: number;
      priority?: number;
      label?: string;
    },
    render: (props: Props) => unknown
  ): unknown;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    webServer: WebServerService;
    connection: ConnectionService;
    systemPrompt: SystemPromptService;
    llm: LlmService;
    layout: LayoutService;
    slots: SlotsService;
    inloeGatewayTokens?: {
      tokenForSession(sessionId: string): string | undefined;
      anyActiveToken(): string | undefined;
      managementToken(): string | undefined;
    };
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'sidebar.brand.mark': {
      kind: 'single';
      scope: 'root';
      owner?: { size?: number };
    };
    'sidebar.brand.name': { kind: 'single'; scope: 'root' };
    'sidebar.workspaces': {
      kind: 'single';
      scope: 'root';
      owner?: { wide?: boolean };
    };
    'sidebar.footer.action': {
      kind: 'list';
      scope: 'root';
      owner?: { wide?: boolean };
    };
    'sidebar.panellist': {
      kind: 'list';
      scope: 'root';
      owner?: { size?: number; active?: boolean };
    };
    'settings.plugins.tab': {
      kind: 'list';
      scope: 'root';
      owner?: Record<string, unknown>;
    };
    main: {
      kind: 'keyed';
      scope: 'root';
      owner?: Record<string, unknown>;
    };
  }
}
