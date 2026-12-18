import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callGoogleWorkspaceMcpTool,
  discoverGoogleWorkspaceMcp,
  getGoogleWorkspacePublicToolName,
  isGoogleWorkspaceMcpUrl,
  type GoogleWorkspaceApprovalResponse,
} from '../server/googleWorkspaceMcp.ts';

const calendarUrl = 'https://calendarmcp.googleapis.com/mcp/v1';
const accessToken = 'test-access-token';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function withFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>
): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    return handler(String(input), init || {});
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test('Google Workspace tool aliases are stable, service-qualified, and within provider limits', () => {
  const calendarName = getGoogleWorkspacePublicToolName('calendar', 'create_event');
  const gmailName = getGoogleWorkspacePublicToolName('gmail', 'create_event');
  assert.equal(calendarName, getGoogleWorkspacePublicToolName('calendar', 'create_event'));
  assert.notEqual(calendarName, gmailName);
  assert.match(calendarName, /^gws_calendar_/);
  assert.ok(calendarName.length <= 64);
  assert.ok(gmailName.length <= 64);

  const longName = getGoogleWorkspacePublicToolName('drive', 'a'.repeat(200));
  assert.ok(longName.length <= 64);
  assert.match(longName, /^gws_drive_/);
});

test('Google Workspace endpoint detection is limited to approved HTTPS /mcp/v1 hosts', () => {
  assert.equal(isGoogleWorkspaceMcpUrl(calendarUrl), true);
  assert.equal(isGoogleWorkspaceMcpUrl('https://gmailmcp.googleapis.com/mcp/v1'), true);
  assert.equal(isGoogleWorkspaceMcpUrl('https://people.googleapis.com/mcp/v1'), true);
  assert.equal(isGoogleWorkspaceMcpUrl('http://calendarmcp.googleapis.com/mcp/v1'), false);
  assert.equal(isGoogleWorkspaceMcpUrl('https://example.com/mcp/v1'), false);
  assert.equal(isGoogleWorkspaceMcpUrl('https://calendarmcp.googleapis.com/mcp/v1self'), false);
  assert.equal(isGoogleWorkspaceMcpUrl('https://calendarmcp.googleapis.com/mcp/v1?redirect=1'), false);
  assert.equal(isGoogleWorkspaceMcpUrl('https://user:pass@calendarmcp.googleapis.com/mcp/v1'), false);
});

test('Google Workspace discovery uses server/discover then paginated tools/list with elicitation metadata', async () => {
  const requests: Array<{ url: string; init: RequestInit; body: Record<string, unknown> }> = [];
  const restore = withFetch((url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    requests.push({ url, init, body });
    if (body.method === 'server/discover') {
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          _meta: {
            'io.modelcontextprotocol/serverInfo': {
              name: 'Google Calendar',
              version: '1.0.0',
            },
          },
        },
      });
    }
    if (body.method === 'tools/list') {
      const params = body.params as Record<string, unknown>;
      if (params.cursor === 'page-2') {
        return jsonResponse({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [{ name: 'create_event', description: 'Create a Calendar event', inputSchema: { type: 'object' } }],
          },
        });
      }
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          tools: [{ name: 'list_events', inputSchema: { type: 'object' } }],
          nextCursor: 'page-2',
        },
      });
    }
    throw new Error('Unexpected RPC method');
  });

  try {
    const result = await discoverGoogleWorkspaceMcp(calendarUrl, accessToken);
    assert.equal(result.serverInfo?.name, 'Google Calendar');
    assert.deepEqual(result.tools.map((tool) => tool.name), ['list_events', 'create_event']);
    assert.equal(requests.length, 3);
    assert.equal(requests[0].body.method, 'server/discover');
    const discoveryParams = requests[0].body.params as Record<string, unknown>;
    const discoveryMeta = discoveryParams._meta as Record<string, unknown>;
    assert.equal(discoveryMeta['io.modelcontextprotocol/protocolVersion'], '2026-07-28');
    assert.deepEqual(discoveryMeta['io.modelcontextprotocol/clientCapabilities'], { elicitation: { form: {} } });
    assert.deepEqual(discoveryMeta['io.modelcontextprotocol/clientInfo'], {
      name: 'Jarvis Command',
      version: '1.0.0',
    });
    const discoveryHeaders = new Headers(requests[0].init.headers);
    assert.equal(discoveryHeaders.get('Mcp-Protocol-Version'), '2026-07-28');
    assert.equal(discoveryHeaders.get('Mcp-Method'), 'server/discover');
    assert.equal(discoveryHeaders.get('Mcp-Name'), null);
    assert.equal(
      discoveryMeta['io.modelcontextprotocol/protocolVersion'],
      discoveryHeaders.get('Mcp-Protocol-Version')
    );

    assert.equal(requests[1].body.method, 'tools/list');
    assert.equal(requests[2].body.method, 'tools/list');

    const params = requests[1].body.params as Record<string, unknown>;
    const meta = params._meta as Record<string, unknown>;
    assert.equal(meta['io.modelcontextprotocol/protocolVersion'], '2026-07-28');
    assert.deepEqual(meta['io.modelcontextprotocol/clientCapabilities'], { elicitation: { form: {} } });

    const headers = new Headers(requests[1].init.headers);
    assert.equal(headers.get('Authorization'), 'Bearer test-access-token');
    assert.equal(headers.get('Mcp-Protocol-Version'), '2026-07-28');
    assert.equal(headers.get('Mcp-Method'), 'tools/list');
    assert.equal(headers.get('Mcp-Name'), null);
    assert.equal(headers.get('Accept-Language'), 'en-PH, en;q=0.9');

    const listMeta = (requests[1].body.params as Record<string, unknown>)._meta as Record<string, unknown>;
    assert.equal(listMeta['io.modelcontextprotocol/protocolVersion'], headers.get('Mcp-Protocol-Version'));
  } finally {
    restore();
  }
});

test('Google Workspace discovery accepts a successful JSON-RPC result returned with a non-2xx HTTP status', async () => {
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (body.method === 'server/discover') {
      return jsonResponse({ jsonrpc: '2.0', id: body.id, result: {} });
    }
    if (body.method === 'tools/list') {
      return new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          resultType: 'complete',
          tools: [{ name: 'search_threads', inputSchema: { type: 'object' } }],
        },
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error('Unexpected RPC method');
  });

  try {
    const result = await discoverGoogleWorkspaceMcp('https://gmailmcp.googleapis.com/mcp/v1', accessToken);
    assert.deepEqual(result.tools.map((tool) => tool.name), ['search_threads']);
  } finally {
    restore();
  }
});

test('Google Workspace preserves JSON-RPC permission errors returned with a non-2xx HTTP status', async () => {
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: body.id,
      error: { code: -32003, message: 'The caller does not have permission.' },
    }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  try {
    await assert.rejects(
      callGoogleWorkspaceMcpTool('https://gmailmcp.googleapis.com/mcp/v1', accessToken, 'search_threads', {}),
      /The caller does not have permission.*HTTP 403/
    );
  } finally {
    restore();
  }
});

test('Google Workspace tool calls preserve exact approval choices while keeping continuation state server-side', async () => {
  const requestState = JSON.stringify({ elicitationId: 'private-id', requestBinding: 'private-binding' });
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    assert.equal(body.method, 'tools/call');
    const requestHeaders = new Headers(init.headers);
    assert.equal(requestHeaders.get('Mcp-Method'), 'tools/call');
    assert.equal(requestHeaders.get('Mcp-Name'), 'create_event');
    assert.equal(requestHeaders.get('Mcp-Protocol-Version'), '2026-07-28');
    const params = body.params as Record<string, unknown>;
    assert.equal(params.name, requestHeaders.get('Mcp-Name'));
    assert.deepEqual(params.arguments, { calendarId: 'primary', summary: 'Design review' });
    assert.ok((params._meta as Record<string, unknown>)['io.modelcontextprotocol/clientCapabilities']);
    return jsonResponse({
      jsonrpc: '2.0',
      id: body.id,
      result: {
        resultType: 'input_required',
        inputRequests: {
          approval_choice: {
            method: 'elicitation/create',
            params: {
              mode: 'form',
              message: '**Design review**\nTue · 10:00–10:30 AM',
              requestedSchema: {
                type: 'object',
                required: ['approval_choice'],
                properties: {
                  approval_choice: {
                    type: 'string',
                    title: 'Allow Jarvis to create this event?',
                    enum: ['ALLOW_ONCE', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
                    enumNames: ['Allow once', 'Always allow this tool', 'Do not allow'],
                  },
                },
              },
            },
          },
        },
        requestState,
      },
    });
  });

  try {
    const result = await callGoogleWorkspaceMcpTool(calendarUrl, accessToken, 'create_event', {
      calendarId: 'primary',
      summary: 'Design review',
    });
    assert.equal(result.approval?.question, 'Allow Jarvis to create this event?');
    assert.equal(result.approval?.message, '**Design review**\nTue · 10:00–10:30 AM');
    assert.deepEqual(result.approval?.choices.map((choice) => choice.value), ['ALLOW_ONCE', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE']);
    assert.equal(result.approval?.requestState, requestState);
  } finally {
    restore();
  }
});

test('Google Workspace approval parser supports oneOf decision schemas', async () => {
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return jsonResponse({
      jsonrpc: '2.0',
      id: body.id,
      result: {
        resultType: 'input_required',
        inputRequests: {
          approval_choice: {
            method: 'elicitation/create',
            params: {
              mode: 'form',
              message: 'Review this action.',
              requestedSchema: {
                type: 'object',
                properties: {
                  approval_choice: {
                    title: 'Allow this action?',
                    oneOf: [
                      { const: 'ALLOW_ONCE', title: 'Allow once' },
                      { const: 'DENY_ONCE', title: 'Do not allow' },
                    ],
                  },
                },
              },
            },
          },
        },
        requestState: '{"opaque":"one-of"}',
      },
    });
  });

  try {
    const result = await callGoogleWorkspaceMcpTool(calendarUrl, accessToken, 'create_event', {});
    assert.deepEqual(result.approval?.choices, [
      { value: 'ALLOW_ONCE', label: 'Allow once' },
      { value: 'DENY_ONCE', label: 'Do not allow' },
    ]);
  } finally {
    restore();
  }
});

test('Google Workspace approval retry binds the exact arguments and sends response fields at the expected level', async () => {
  const originalArgs = { calendarId: 'primary', summary: 'Design review' };
  const requestState = '{"opaque":"state"}';
  const approvalResponse: GoogleWorkspaceApprovalResponse = { action: 'accept', value: 'ALLOW_ONCE' };
  let observedParams: Record<string, unknown> | undefined;
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    observedParams = body.params as Record<string, unknown>;
    return jsonResponse({
      jsonrpc: '2.0',
      id: body.id,
      result: {
        resultType: 'complete',
        content: [{ type: 'text', text: 'Event created' }],
      },
    });
  });

  try {
    const result = await callGoogleWorkspaceMcpTool(calendarUrl, accessToken, 'create_event', originalArgs, {
      requestState,
      requestKey: 'approval_choice',
      responseFieldName: 'approval_choice',
      response: approvalResponse,
    });
    assert.equal(result.result.resultType, 'complete');
    assert.deepEqual(observedParams?.arguments, originalArgs);
    assert.equal(observedParams?.requestState, requestState);
    assert.deepEqual(observedParams?.inputResponses, {
      approval_choice: {
        action: 'accept',
        content: { approval_choice: 'ALLOW_ONCE' },
      },
    });
    assert.ok(observedParams?._meta);
  } finally {
    restore();
  }
});

test('Google Workspace MCP accepts JSON-RPC payloads sent in SSE event streams', async () => {
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(
      `event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: { tools: [{ name: 'list_events', inputSchema: { type: 'object' } }] },
      })}\n\n`,
      {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }
    );
  });

  try {
    const result = await callGoogleWorkspaceMcpTool(calendarUrl, accessToken, 'list_events', {});
    assert.equal(result.result.tools instanceof Array, true);
  } finally {
    restore();
  }
});

test('Google Workspace MCP rejects JSON-RPC responses with a mismatched request ID', async () => {
  const restore = withFetch((_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return jsonResponse({
      jsonrpc: '2.0',
      id: Number(body.id) + 1,
      result: { content: [{ type: 'text', text: 'This response belongs to another request.' }] },
    });
  });

  try {
    await assert.rejects(
      callGoogleWorkspaceMcpTool(calendarUrl, accessToken, 'list_events', {}),
      /mismatched JSON-RPC response/
    );
  } finally {
    restore();
  }
});
