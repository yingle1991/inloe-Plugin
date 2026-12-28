declare module '@deepseek-ai/dsh-client-runtime/client' {
  export interface SlotsService {
    inject(slotName: string, factory: () => unknown): unknown;
    register(options: Record<string, unknown>, component: unknown): unknown;
  }

  export interface ClientContext {
    slots: SlotsService;
  }
}
