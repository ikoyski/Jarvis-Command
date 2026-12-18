import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoogleWorkspaceApprovalManager } from '../server/googleWorkspace/approvalManager.ts';
import type { GoogleWorkspaceApprovalRequest } from '../server/googleWorkspaceMcp.ts';

const calendarServer = {
  id: 'ext-google-calendar',
  name: 'Google Calendar',
  url: 'https://calendarmcp.googleapis.com/mcp/v1',
  status: 'connected',
  googleWorkspace: { oauthConnectionId: 'calendar-oauth-connection' },
};

function approvalRequest(requestState: string): GoogleWorkspaceApprovalRequest {
  return {
    requestKey: 'approval_choice',
    responseFieldName: 'approval_choice',
    message: 'Google Calendar requests approval to create an event.',
    question: 'Allow this event to be created?',
    choices: [
      { value: 'ALLOW_ONCE', label: 'Allow once' },
      { value: 'DENY_ONCE', label: "Don't allow" },
    ],
    requestState,
  };
}

function inputRequiredResult(requestState: string) {
  return {
    resultType: 'input_required',
    requestState,
    inputRequests: {
      approval_choice: {
        method: 'elicitation/create',
        params: {
          mode: 'form',
          message: 'Please confirm this Google Calendar action.',
          requestedSchema: {
            type: 'object',
            properties: {
              approval_choice: {
                type: 'string',
                title: 'Allow this action?',
                enum: ['ALLOW_ONCE', 'DENY_ONCE'],
                enumNames: ['Allow once', "Don't allow"],
              },
            },
          },
        },
      },
    },
  };
}

function jsonRpcResponse(id: number, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Workspace approval retries the exact tool arguments and consumes the approval ID once', async () => {
  const manager = new GoogleWorkspaceApprovalManager();
  const args = { summary: 'Dentist appointment', start: '2026-12-20T09:00:00+08:00' };
  const approval = manager.create(
    calendarServer,
    'gws_calendar_create_event_12345678',
    'create_event',
    args,
    approvalRequest('opaque-request-state')
  );
  const recorded: Array<Record<string, unknown>> = [];
  let capturedParams: Record<string, unknown> | undefined;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { id: number; params: Record<string, unknown> };
    capturedParams = body.params;
    return jsonRpcResponse(body.id, {
      resultType: 'complete',
      content: [{ type: 'text', text: JSON.stringify({ eventId: 'event-123', summary: args.summary }) }],
    });
  }) as typeof fetch;

  try {
    const result = await manager.respond(approval.id, { action: 'accept', value: 'ALLOW_ONCE' }, {
      getServer: (id) => id === calendarServer.id ? calendarServer : undefined,
      getAccessToken: async () => 'google-access-token',
      recordLog: (log) => recorded.push(log as unknown as Record<string, unknown>),
    });

    assert.equal(result.status, 'completed');
    assert.deepEqual(result.result, { eventId: 'event-123', summary: args.summary });
    assert.equal(capturedParams?.name, 'create_event');
    assert.deepEqual(capturedParams?.arguments, args);
    assert.equal(capturedParams?.requestState, 'opaque-request-state');
    assert.deepEqual(capturedParams?.inputResponses, {
      approval_choice: {
        action: 'accept',
        content: { approval_choice: 'ALLOW_ONCE' },
      },
    });
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].status, 'ok');

    await assert.rejects(
      manager.respond(approval.id, { action: 'accept', value: 'ALLOW_ONCE' }, {
        getServer: () => calendarServer,
        getAccessToken: async () => 'google-access-token',
        recordLog: () => undefined,
      }),
      /no longer available/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Workspace approval manager stops after the configured maximum elicitation rounds', async () => {
  const manager = new GoogleWorkspaceApprovalManager();
  const recorded: Array<Record<string, unknown>> = [];
  let responseId = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { id: number };
    responseId += 1;
    return jsonRpcResponse(body.id, inputRequiredResult(`next-state-${responseId}`));
  }) as typeof fetch;

  try {
    let nextApproval = manager.create(
      calendarServer,
      'gws_calendar_create_event_12345678',
      'create_event',
      { summary: 'Test event' },
      approvalRequest('initial-state')
    );

    for (let round = 1; round <= 3; round += 1) {
      const result = await manager.respond(nextApproval.id, {
        action: 'accept',
        value: 'ALLOW_ONCE',
      }, {
        getServer: () => calendarServer,
        getAccessToken: async () => 'google-access-token',
        recordLog: (log) => recorded.push(log as unknown as Record<string, unknown>),
      });

      if (round < 3) {
        assert.equal(result.status, 'pending');
        assert.ok(result.pendingApproval);
        nextApproval = result.pendingApproval;
      } else {
        assert.equal(result.status, 'error');
        assert.match(String((result.result as { message: string }).message), /more than 3 approval rounds/);
      }
    }

    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].stopAgent, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Workspace approval validates the selected choice before calling Google', async () => {
  const manager = new GoogleWorkspaceApprovalManager();
  const approval = manager.create(
    calendarServer,
    'gws_calendar_create_event_12345678',
    'create_event',
    { summary: 'Test event' },
    approvalRequest('validation-state')
  );
  let tokenResolved = false;

  await assert.rejects(
    manager.respond(approval.id, { action: 'accept', value: 'UNRECOGNIZED_CHOICE' }, {
      getServer: () => calendarServer,
      getAccessToken: async () => {
        tokenResolved = true;
        return 'google-access-token';
      },
      recordLog: () => undefined,
    }),
    /not valid for this request/
  );
  assert.equal(tokenResolved, false);
});

test('Workspace approval ID is consumed before asynchronous token resolution', async () => {
  const manager = new GoogleWorkspaceApprovalManager();
  const approval = manager.create(
    calendarServer,
    'gws_calendar_create_event_12345678',
    'create_event',
    { summary: 'Single execution only' },
    approvalRequest('single-use-state')
  );

  let releaseToken!: (token: string) => void;
  const tokenPromise = new Promise<string>((resolve) => { releaseToken = resolve; });
  let fetchCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    fetchCount += 1;
    const body = JSON.parse(String(init?.body)) as { id: number };
    return jsonRpcResponse(body.id, {
      resultType: 'complete',
      content: [{ type: 'text', text: '{"created":true}' }],
    });
  }) as typeof fetch;

  try {
    const dependencies = {
      getServer: () => calendarServer,
      getAccessToken: async () => tokenPromise,
      recordLog: () => undefined,
    };
    const first = manager.respond(approval.id, { action: 'accept', value: 'ALLOW_ONCE' }, dependencies);

    await assert.rejects(
      manager.respond(approval.id, { action: 'accept', value: 'ALLOW_ONCE' }, {
        ...dependencies,
        getAccessToken: async () => 'another-token',
      }),
      /no longer available/
    );

    releaseToken('google-access-token');
    const result = await first;
    assert.equal(result.status, 'completed');
    assert.equal(fetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
