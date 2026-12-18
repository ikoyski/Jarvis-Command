import crypto from 'node:crypto';

export const GOOGLE_WORKSPACE_MCP_PROTOCOL_VERSION = '2026-07-28';
export const GOOGLE_WORKSPACE_MCP_ACCEPT_LANGUAGE = 'en-PH, en;q=0.9';

const GOOGLE_WORKSPACE_MCP_HOSTS = new Set([
  'gmailmcp.googleapis.com',
  'drivemcp.googleapis.com',
  'docsmcp.googleapis.com',
  'sheetsmcp.googleapis.com',
  'slidesmcp.googleapis.com',
  'calendarmcp.googleapis.com',
  'chatmcp.googleapis.com',
  'tasksmcp.googleapis.com',
  'people.googleapis.com',
]);

export interface GoogleWorkspaceMcpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface GoogleWorkspaceServerInfo {
  name?: string;
  title?: string;
  version?: string;
  websiteUrl?: string;
  icons?: unknown[];
}

export interface GoogleWorkspaceApprovalChoice {
  value: string;
  label: string;
}

export interface GoogleWorkspaceApprovalRequest {
  requestKey: string;
  responseFieldName: string;
  message: string;
  question: string;
  choices: GoogleWorkspaceApprovalChoice[];
  requestState: string;
}

export interface GoogleWorkspaceMcpCallResult {
  result: Record<string, unknown>;
  approval?: GoogleWorkspaceApprovalRequest;
}

export interface GoogleWorkspaceApprovalResponse {
  action: 'accept' | 'decline' | 'cancel';
  value?: string;
}

export class GoogleWorkspaceMcpError extends Error {
  readonly code?: number;
  readonly data?: unknown;

  constructor(message: string, code?: number, data?: unknown) {
    super(message);
    this.name = 'GoogleWorkspaceMcpError';
    this.code = code;
    this.data = data;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function isGoogleWorkspaceMcpUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' &&
      GOOGLE_WORKSPACE_MCP_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.replace(/\/$/, '') === '/mcp/v1' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

export function getGoogleWorkspaceServiceTitle(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    const titles: Record<string, string> = {
      'gmailmcp.googleapis.com': 'Google Gmail',
      'drivemcp.googleapis.com': 'Google Drive',
      'docsmcp.googleapis.com': 'Google Docs',
      'sheetsmcp.googleapis.com': 'Google Sheets',
      'slidesmcp.googleapis.com': 'Google Slides',
      'calendarmcp.googleapis.com': 'Google Calendar',
      'chatmcp.googleapis.com': 'Google Chat',
      'tasksmcp.googleapis.com': 'Google Tasks',
      'people.googleapis.com': 'Google Contacts',
    };
    return titles[host] || 'Google Workspace';
  } catch {
    return 'Google Workspace';
  }
}

function requestMeta(): Record<string, unknown> {
  return {
    'io.modelcontextprotocol/protocolVersion': GOOGLE_WORKSPACE_MCP_PROTOCOL_VERSION,
    'io.modelcontextprotocol/clientInfo': {
      name: 'Jarvis Command',
      version: '1.0.0',
    },
    'io.modelcontextprotocol/clientCapabilities': {
      elicitation: {
        form: {},
      },
    },
  };
}

function parseSsePayload(raw: string): Record<string, unknown> | undefined {
  const payloads = raw
    .split(/\r?\n\r?\n/)
    .map((block) => block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n'))
    .filter((payload) => payload && payload !== '[DONE]');

  for (let index = payloads.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(payloads[index]) as unknown;
      const record = asRecord(parsed);
      if (record && record.jsonrpc === '2.0') return record;
    } catch {
      // Ignore non-JSON SSE keepalives and unrelated events.
    }
  }
  return undefined;
}

function parseJsonRpcPayload(raw: string, contentType: string): Record<string, unknown> {
  if (contentType.toLowerCase().includes('text/event-stream')) {
    const eventPayload = parseSsePayload(raw);
    if (!eventPayload) {
      throw new Error('Google Workspace MCP returned an SSE response without a JSON-RPC result.');
    }
    return eventPayload;
  }

  try {
    const parsed = asRecord(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    const eventPayload = parseSsePayload(raw);
    if (eventPayload) return eventPayload;
  }
  throw new Error('Google Workspace MCP returned an invalid JSON-RPC response.');
}

let requestSequence = 0;

async function sendJsonRpc(
  url: string,
  accessToken: string,
  method: string,
  params: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!isGoogleWorkspaceMcpUrl(url)) {
    throw new Error('Only the official Google Workspace MCP /mcp/v1 endpoints are supported by this client.');
  }
  if (!accessToken.trim()) throw new Error('A Google Workspace OAuth access token is required.');

  requestSequence += 1;
  const id = requestSequence;
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': GOOGLE_WORKSPACE_MCP_PROTOCOL_VERSION,
      'Accept-Language': GOOGLE_WORKSPACE_MCP_ACCEPT_LANGUAGE,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status >= 300 && response.status < 400) {
    throw new Error('Google Workspace MCP attempted an HTTP redirect. The request was stopped to protect the OAuth bearer token.');
  }
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Google Workspace MCP HTTP error (${response.status}): ${raw.slice(0, 1000)}`);
  }

  const payload = parseJsonRpcPayload(raw, response.headers.get('content-type') || '');
  const rpcError = asRecord(payload.error);
  if (rpcError) {
    const message = stringValue(rpcError.message) || 'Google Workspace MCP returned a JSON-RPC error.';
    throw new GoogleWorkspaceMcpError(message, typeof rpcError.code === 'number' ? rpcError.code : undefined, rpcError.data);
  }
  const result = asRecord(payload.result);
  if (!result) throw new Error('Google Workspace MCP returned no JSON-RPC result.');
  return result;
}

export async function discoverGoogleWorkspaceMcp(
  url: string,
  accessToken: string
): Promise<{ serverInfo?: GoogleWorkspaceServerInfo; tools: GoogleWorkspaceMcpTool[] }> {
  const discovery = await sendJsonRpc(url, accessToken, 'server/discover', {});
  const discoveryMeta = asRecord(discovery._meta);
  const serverInfo = asRecord(discoveryMeta?.['io.modelcontextprotocol/serverInfo']) as GoogleWorkspaceServerInfo | undefined;

  const tools: GoogleWorkspaceMcpTool[] = [];
  let cursor: string | undefined;
  let pageCount = 0;
  do {
    const params = {
      _meta: requestMeta(),
      ...(cursor ? { cursor } : {}),
    };
    const result = await sendJsonRpc(url, accessToken, 'tools/list', params);
    if (Array.isArray(result.tools)) {
      for (const rawTool of result.tools) {
        const tool = asRecord(rawTool);
        if (!tool || typeof tool.name !== 'string' || !tool.name.trim()) continue;
        tools.push({
          name: tool.name,
          ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
          inputSchema: asRecord(tool.inputSchema) || { type: 'object', properties: {} },
          ...(asRecord(tool.annotations) ? { annotations: asRecord(tool.annotations) } : {}),
        });
      }
    }
    cursor = stringValue(result.nextCursor);
    pageCount += 1;
    if (pageCount > 20) throw new Error('Google Workspace MCP returned too many tool-list pages.');
  } while (cursor);

  return { serverInfo, tools };
}

function extractApprovalRequest(result: Record<string, unknown>): GoogleWorkspaceApprovalRequest | undefined {
  if (result.resultType !== 'input_required') return undefined;

  const inputRequests = asRecord(result.inputRequests);
  const requestState = stringValue(result.requestState);
  if (!inputRequests || !requestState || requestState.length > 100_000) {
    throw new Error('Google Workspace MCP returned an incomplete approval challenge.');
  }

  const elicitationEntries = Object.entries(inputRequests)
    .filter(([, raw]) => {
      const entry = asRecord(raw);
      return entry?.method === 'elicitation/create';
    });
  if (elicitationEntries.length !== 1) {
    throw new Error('Jarvis currently supports one Google Workspace form-approval request per tool call.');
  }

  const [requestKey, rawRequest] = elicitationEntries[0];
  const request = asRecord(rawRequest);
  const params = asRecord(request?.params);
  const schema = asRecord(params?.requestedSchema);
  const properties = asRecord(schema?.properties);
  if (params?.mode !== 'form' || !properties || Object.keys(properties).length !== 1) {
    throw new Error('Google Workspace returned an unsupported approval form. No action was executed.');
  }

  const [fieldName, rawField] = Object.entries(properties)[0];
  const field = asRecord(rawField);
  let choices: GoogleWorkspaceApprovalChoice[] = [];
  if (Array.isArray(field?.enum)) {
    const enumNames = Array.isArray(field.enumNames)
      ? field.enumNames.filter((value): value is string => typeof value === 'string')
      : [];
    choices = field.enum
      .filter((value): value is string => typeof value === 'string')
      .map((value, index) => ({
        value,
        label: enumNames[index] || value,
      }));
  } else if (Array.isArray(field?.oneOf)) {
    choices = field.oneOf
      .map((option) => asRecord(option))
      .filter((option): option is Record<string, unknown> => option !== undefined && typeof option.const === 'string')
      .map((option) => ({
        value: option.const as string,
        label: stringValue(option.title) || option.const as string,
      }));
  }

  if (fieldName !== 'approval_choice' || (field?.type !== 'string' && !Array.isArray(field?.oneOf)) ||
      !choices.some((choice) => choice.value === 'ALLOW_ONCE') ||
      !choices.some((choice) => choice.value === 'DENY_ONCE')) {
    throw new Error('Google Workspace returned an approval form that Jarvis cannot safely render.');
  }

  return {
    requestKey,
    responseFieldName: fieldName,
    message: stringValue(params?.message) || 'Google Workspace requires your approval before continuing.',
    question: stringValue(field?.title) || 'Allow this Google Workspace action?',
    choices,
    requestState,
  };
}

export async function callGoogleWorkspaceMcpTool(
  url: string,
  accessToken: string,
  name: string,
  args: Record<string, unknown>,
  continuation?: {
    requestState: string;
    requestKey: string;
    responseFieldName: string;
    response: GoogleWorkspaceApprovalResponse;
  }
): Promise<GoogleWorkspaceMcpCallResult> {
  const params: Record<string, unknown> = {
    name,
    arguments: args,
    _meta: requestMeta(),
  };
  if (continuation) {
    params.requestState = continuation.requestState;
    params.inputResponses = {
      [continuation.requestKey]: continuation.response.action === 'accept'
        ? {
            action: 'accept',
            content: {
              [continuation.responseFieldName]: continuation.response.value,
            },
          }
        : {
            action: continuation.response.action,
          },
    };
  }

  const result = await sendJsonRpc(url, accessToken, 'tools/call', params);
  const approval = extractApprovalRequest(result);
  return { result, ...(approval ? { approval } : {}) };
}

export function createGoogleWorkspaceApprovalId(): string {
  return crypto.randomBytes(24).toString('base64url');
}
