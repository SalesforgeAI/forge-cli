import { CliError } from "./errors.js";
import {
  getProduct,
  type ApiRequest,
  type ProductId,
} from "./types.js";

export interface ApiExecutorOptions {
  keys: Partial<Record<ProductId, string>>;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
  getMcpClientName?: () => string | undefined;
}

export class ApiExecutor {
  private readonly keys: Partial<Record<ProductId, string>>;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly getMcpClientName: (() => string | undefined) | undefined;

  constructor(options: ApiExecutorOptions) {
    this.keys = options.keys;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.getMcpClientName = options.getMcpClientName;
  }

  async execute(request: ApiRequest): Promise<unknown> {
    const product = getProduct(request.product);
    const key = this.keys[request.product];
    if (!key) {
      throw new CliError(`${product.displayName} API key is required`, {
        code: "AUTH_ERROR",
        exitCode: 3,
      });
    }

    const url = buildUrl(request.baseUrl ?? product.baseUrl, request.path, request.query);
    const headers: Record<string, string> = {
      ...request.headers,
      Authorization: product.authScheme === "bearer" ? withBearerPrefix(key) : key,
      Accept: request.raw ? "*/*" : request.text ? "text/plain" : "application/json",
      "X-Source": "forge-cli",
    };

    const clientName = this.getMcpClientName?.()?.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 128);
    if (clientName) headers["X-MCP-Client"] = clientName;

    const init: RequestInit = {
      method: request.method,
      headers,
    };

    if (request.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(request.body);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    init.signal = controller.signal;

    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new CliError(`API request timed out after ${this.timeoutMs}ms`, {
          code: "REQUEST_TIMEOUT",
          exitCode: 1,
        });
      }
      throw new CliError(error instanceof Error ? error.message : String(error), {
        code: "NETWORK_ERROR",
        exitCode: 1,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const body = await response.text();
      throw new CliError(`${product.displayName} API error ${response.status}: ${body}`, {
        code: response.status === 401 || response.status === 403 ? "AUTH_ERROR" : "API_ERROR",
        exitCode: response.status === 401 || response.status === 403 ? 3 : 1,
        details: { status: response.status, body },
      });
    }

    if (response.status === 204) return {};

    if (request.raw) {
      const buffer = await response.arrayBuffer();
      return {
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        data: Buffer.from(buffer).toString("base64"),
      };
    }

    const text = await response.text();
    if (!text.trim()) return {};
    if (request.text) return text;
    return JSON.parse(text) as unknown;
  }
}

function buildUrl(baseUrl: string, path: string, query?: ApiRequest["query"]): string {
  const url = new URL(`${baseUrl}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item));
    } else if (value !== undefined && value !== null && value !== "") {
      url.searchParams.append(key, String(value));
    }
  }
  return url.toString();
}

function withBearerPrefix(key: string): string {
  return key.toLowerCase().startsWith("bearer ") ? key : `Bearer ${key}`;
}
