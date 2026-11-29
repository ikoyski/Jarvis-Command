import { type Content, type FunctionDeclaration, Type } from '@google/genai';
import { execFile, spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type {
  AgentEngineStatus,
  EngineMode,
  McpToolInfo,
  ToolExecutionLog,
  VoicePersona,
  WebUiPayload,
} from '../src/types/assistant.ts';
import {
  formatApiErrorMessage,
  getGeminiClient,
  isGeminiConfigured,
  isTransientModelError,
  withExponentialBackoff,
} from './geminiClient.ts';
import { mcpManager } from './mcpManager.ts';

const execFileAsync = promisify(execFile);

let cachedClaudeCheck: { available: boolean; version: string | null; checkedAt: number } | null =
  null;

function getClaudeBinary(): string {
  const configured = process.env.CLAUDE_CODE_PATH?.trim();
  if (configured && /^[a-zA-Z0-9_./\\-]+$/.test(configured)) {
    return configured;
  }
  return 'claude';
}

export async function checkClaudeCli(): Promise<{ available: boolean; version: string | null }> {
  if (cachedClaudeCheck && Date.now() - cachedClaudeCheck.checkedAt < 60_000) {
    return { available: cachedClaudeCheck.available, version: cachedClaudeCheck.version };
  }
  try {
    const { stdout } = await execFileAsync(getClaudeBinary(), ['--version'], {
      timeout: 2500,
    });
    const version = stdout.trim() || 'installed';
    cachedClaudeCheck = { available: true, version, checkedAt: Date.now() };
    return { available: true, version };
  } catch {
    cachedClaudeCheck = { available: false, version: null, checkedAt: Date.now() };
    return { available: false, version: null };
  }
}

function getValidatedDockerContainer(): string | null {
  const raw = process.env.CLAUDE_CODE_DOCKER_CONTAINER?.trim();
  if (!raw) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(raw)) {
    return null;
  }
  return raw;
}

function getValidatedBridgeUrl(): URL | null {
  const raw = process.env.CLAUDE_CODE_BRIDGE_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getEngineStatus(preferredMode: EngineMode): Promise<AgentEngineStatus> {
  const cli = await checkClaudeCli();
  const dockerContainer = getValidatedDockerContainer();
  const bridgeUrl = getValidatedBridgeUrl();
  const openRouterConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const openRouterModel = process.env.OPENROUTER_MODEL?.trim() || 'anthropic/claude-sonnet-4';
  const anthropicConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const geminiReady = isGeminiConfigured();
  const haUrlConfigured = Boolean(process.env.HOME_ASSISTANT_URL?.trim());
  const haTokenConfigured = Boolean(process.env.HOME_ASSISTANT_TOKEN?.trim());

  let effectiveEngine = 'Gemini 4 + MCP Orchestrator';
  if (preferredMode === 'claude-code-cli' && cli.available) {
    effectiveEngine = `Claude Code CLI (${cli.version})`;
  } else if (preferredMode === 'claude-docker-bridge' && (bridgeUrl || dockerContainer)) {
    effectiveEngine = bridgeUrl
      ? 'Claude Code LAN Bridge'
      : `Claude Code Docker (${dockerContainer})`;
  } else if (preferredMode === 'openrouter-claude' && openRouterConfigured) {
    effectiveEngine = `OpenRouter (${openRouterModel})`;
  } else if (preferredMode === 'anthropic-api' && anthropicConfigured) {
    effectiveEngine = 'Anthropic Claude API + MCP';
  } else if (preferredMode === 'auto') {
    if (cli.available) {
      effectiveEngine = `Claude Code CLI (${cli.version})`;
    } else if (bridgeUrl || dockerContainer) {
      effectiveEngine = bridgeUrl
        ? 'Claude Code LAN Bridge'
        : `Claude Code Docker (${dockerContainer})`;
    } else if (openRouterConfigured) {
      effectiveEngine = `OpenRouter (${openRouterModel})`;
    } else if (anthropicConfigured) {
      effectiveEngine = 'Anthropic Claude API + MCP';
    } else if (geminiReady) {
      effectiveEngine = 'Gemini 4 + MCP Orchestrator';
    }
  }

  return {
    preferredMode,
    effectiveEngine,
    claudeCliAvailable: cli.available,
    claudeCliVersion: cli.version,
    claudeDockerContainer: dockerContainer,
    claudeBridgeConfigured: Boolean(bridgeUrl),
    openRouterConfigured,
    openRouterModel,
    anthropicApiConfigured: anthropicConfigured,
    geminiConfigured: geminiReady,
    homeAssistantUrlConfigured: haUrlConfigured,
    homeAssistantTokenConfigured: haTokenConfigured,
    homeAssistantLiveConfigured: mcpManager.isLiveHomeAssistantConfigured(),
    mcpServerCount: mcpManager.listServers().filter((s) => s.status === 'connected').length,
    mcpToolCount: mcpManager.listAllTools().length,
  };
}

function buildSystemInstruction(voicePersona: VoicePersona, tools: McpToolInfo[]): string {
  const toolListText = tools.map((t) => `- ${t.name} (${t.serverId}): ${t.description}`).join('\n');
  return [
    `You are Jarvis Command, a voice-first intelligent assistant with direct MCP tool execution and dynamic WebUI rendering.`,
    `Persona guidance: ${voicePersona.systemPersonaHint}`,
    `Keep your spoken reply natural, direct, and concise (typically 1-4 sentences, no markdown formatting symbols like asterisks or backticks in the spoken answer) because it will be synthesized to speech.`,
    `Always use real MCP tools when the user asks about smart home devices, Home Assistant, workspace files, host metrics, weather, maps, or connected external tools.`,
    `Whenever displaying a visual page, dashboard, map, code view, YouTube video, webpage, or structured briefing improves comprehension—or whenever the user asks to "show", "display", "open", "play", "watch", "map", or "visualize" something—call the \`present_webui\` tool with a complete payload matching one of the supported kinds (\`home_dashboard\`, \`tactical_map\`, \`analytics_dashboard\`, \`code_workspace\`, \`briefing_page\`, or \`web_embed\`).`,
    `When the user asks to open or play a YouTube video (e.g. "open a YouTube video about..."), first call \`web_search_youtube\` to obtain a real playable \`videoId\` and \`url\`, then call \`present_webui\` with \`kind: "web_embed"\` and \`embedMode: "youtube"\`.`,
    `When the user asks to open a webpage, optionally call \`web_inspect_url\` first, then call \`present_webui\` with \`kind: "web_embed"\` and \`embedMode: "webpage"\`.`,
    `Active MCP tools:\n${toolListText}`,
  ].join('\n\n');
}

const PRESENT_WEBUI_JSON_SCHEMA = {
  type: 'object',
  description:
    'Display a rich interactive WebUI view to the user in the main console stage (smart home dashboard, tactical map, analytics dashboard, code workspace, briefing page, or embedded YouTube video / webpage).',
  properties: {
    kind: {
      type: 'string',
      enum: [
        'home_dashboard',
        'tactical_map',
        'analytics_dashboard',
        'code_workspace',
        'briefing_page',
        'web_embed',
      ],
      description: 'The WebUI template type to render.',
    },
    title: { type: 'string', description: 'Title of the WebUI view.' },
    subtitle: { type: 'string', description: 'Short subtitle describing the view context.' },
    payloadJson: {
      type: 'string',
      description:
        'JSON string containing the full WebUI fields for the selected kind: ' +
        'For home_dashboard: { entities: HomeEntity[], scenes: string[], totalPowerWatts: number, connectionMode: "live-ha"|"local-mcp-bridge" }. ' +
        'For tactical_map: { centerLat: number, centerLng: number, markers: [{id,label,category,lat,lng,status,details}], routes: [{id,label,fromId,toId,distanceKm,etaMinutes}], weatherSummary?: string }. ' +
        'For analytics_dashboard: { kpis: [{label,value,delta,tone}], series: [{label,value,secondaryValue}], seriesLabel: string, tableHeaders: string[], tableRows: string[][] }. ' +
        'For code_workspace: { files: [{path,language,content}], terminalOutput: string, commandRan?: string }. ' +
        'For briefing_page: { summary: string, sections: [{heading,body,items}], actions: [{label,prompt}] }. ' +
        'For web_embed: { url: string, embedMode: "youtube"|"webpage", youtubeVideoId?: string, channel?: string, autoplay?: boolean }.',
    },
  },
  required: ['kind', 'title', 'subtitle', 'payloadJson'],
};

function parsePresentWebUiArgs(args: Record<string, unknown>): WebUiPayload | undefined {
  const kind = String(args.kind || '') as WebUiPayload['kind'];
  const title = String(args.title || 'Assistant View');
  const subtitle = String(args.subtitle || '');
  let extra: Record<string, unknown> = {};
  if (typeof args.payloadJson === 'string') {
    try {
      extra = JSON.parse(args.payloadJson);
    } catch {
      return undefined;
    }
  } else if (typeof args.payload === 'object' && args.payload !== null) {
    extra = args.payload as Record<string, unknown>;
  } else {
    extra = args;
  }

  if (kind === 'home_dashboard') {
    const entities = Array.isArray(extra.entities)
      ? extra.entities
      : mcpManager.getHomeEntitiesSnapshot();
    const totalPowerWatts =
      typeof extra.totalPowerWatts === 'number'
        ? extra.totalPowerWatts
        : entities.reduce((acc: number, e: { attributes?: { powerWatts?: number } }) => acc + (e.attributes?.powerWatts || 0), 0);
    return {
      kind: 'home_dashboard',
      title,
      subtitle,
      entities,
      scenes: Array.isArray(extra.scenes)
        ? (extra.scenes as string[])
        : ['Movie Night', 'Morning Focus', 'Away Lockup', 'Workshop Bright'],
      totalPowerWatts,
      connectionMode: mcpManager.isLiveHomeAssistantConfigured() ? 'live-ha' : 'local-mcp-bridge',
    };
  }

  if (kind === 'tactical_map') {
    return {
      kind: 'tactical_map',
      title,
      subtitle,
      centerLat: typeof extra.centerLat === 'number' ? extra.centerLat : 37.7749,
      centerLng: typeof extra.centerLng === 'number' ? extra.centerLng : -122.4194,
      markers: Array.isArray(extra.markers) ? extra.markers : [],
      routes: Array.isArray(extra.routes) ? extra.routes : [],
      weatherSummary: typeof extra.weatherSummary === 'string' ? extra.weatherSummary : undefined,
    };
  }

  if (kind === 'analytics_dashboard') {
    return {
      kind: 'analytics_dashboard',
      title,
      subtitle,
      kpis: Array.isArray(extra.kpis) ? extra.kpis : [],
      series: Array.isArray(extra.series) ? extra.series : [],
      seriesLabel: typeof extra.seriesLabel === 'string' ? extra.seriesLabel : 'Telemetry',
      tableHeaders: Array.isArray(extra.tableHeaders) ? extra.tableHeaders : [],
      tableRows: Array.isArray(extra.tableRows) ? extra.tableRows : [],
    };
  }

  if (kind === 'code_workspace') {
    return {
      kind: 'code_workspace',
      title,
      subtitle,
      files: Array.isArray(extra.files) ? extra.files : [],
      terminalOutput: typeof extra.terminalOutput === 'string' ? extra.terminalOutput : '',
      commandRan: typeof extra.commandRan === 'string' ? extra.commandRan : undefined,
    };
  }

  if (kind === 'briefing_page') {
    return {
      kind: 'briefing_page',
      title,
      subtitle,
      summary: typeof extra.summary === 'string' ? extra.summary : '',
      sections: Array.isArray(extra.sections) ? extra.sections : [],
      actions: Array.isArray(extra.actions) ? extra.actions : [],
    };
  }

  if (kind === 'web_embed') {
    const rawUrl = typeof extra.url === 'string' ? extra.url.trim() : '';
    let safeUrl = '';
    let youtubeVideoId =
      typeof extra.youtubeVideoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(extra.youtubeVideoId)
        ? extra.youtubeVideoId
        : undefined;

    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          safeUrl = parsed.toString();
          if (!youtubeVideoId) {
            const host = parsed.hostname.toLowerCase();
            if (host.includes('youtube.com')) {
              const v = parsed.searchParams.get('v');
              if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
                youtubeVideoId = v;
              } else {
                const seg = parsed.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
                if (seg?.[1]) youtubeVideoId = seg[1];
              }
            } else if (host === 'youtu.be') {
              const seg = parsed.pathname.replace(/^\//, '').slice(0, 11);
              if (/^[a-zA-Z0-9_-]{11}$/.test(seg)) youtubeVideoId = seg;
            }
          }
        }
      } catch {
        safeUrl = '';
      }
    }

    if (!safeUrl && youtubeVideoId) {
      safeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`;
    }

    if (!safeUrl) return undefined;

    const embedMode: 'youtube' | 'webpage' =
      extra.embedMode === 'youtube' || Boolean(youtubeVideoId) ? 'youtube' : 'webpage';

    return {
      kind: 'web_embed',
      title,
      subtitle,
      url: safeUrl,
      embedMode,
      youtubeVideoId,
      channel: typeof extra.channel === 'string' ? extra.channel : undefined,
      autoplay: typeof extra.autoplay === 'boolean' ? extra.autoplay : true,
    };
  }

  return undefined;
}

function jsonSchemaToGeminiSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') {
    return {
      type: Type.OBJECT,
      properties: {
        _placeholder: { type: Type.STRING, description: 'Optional unused parameter' },
      },
    };
  }

  const rawType = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  const desc = typeof schema.description === 'string' ? schema.description : undefined;

  if (rawType === 'string') {
    const out: Record<string, unknown> = { type: Type.STRING };
    if (desc) out.description = desc;
    if (Array.isArray(schema.enum)) out.enum = schema.enum;
    return out;
  }
  if (rawType === 'number') {
    return { type: Type.NUMBER, ...(desc ? { description: desc } : {}) };
  }
  if (rawType === 'integer') {
    return { type: Type.INTEGER, ...(desc ? { description: desc } : {}) };
  }
  if (rawType === 'boolean') {
    return { type: Type.BOOLEAN, ...(desc ? { description: desc } : {}) };
  }
  if (rawType === 'array') {
    const items = (schema.items as Record<string, unknown>) || { type: 'string' };
    return {
      type: Type.ARRAY,
      items: jsonSchemaToGeminiSchema(items),
      ...(desc ? { description: desc } : {}),
    };
  }

  const rawProps = (schema.properties as Record<string, Record<string, unknown>>) || {};
  const properties: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawProps)) {
    properties[key] = jsonSchemaToGeminiSchema(val);
  }
  if (Object.keys(properties).length === 0) {
    properties._unused = { type: Type.STRING, description: 'No arguments required' };
  }
  const out: Record<string, unknown> = {
    type: Type.OBJECT,
    properties,
  };
  if (desc) out.description = desc;
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    out.required = schema.required.filter((r) => typeof r === 'string' && r in properties);
  }
  return out;
}

async function runGeminiMcpTurn(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  voicePersona: VoicePersona;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const ai = getGeminiClient();
  const mcpTools = mcpManager.listAllTools();
  const systemInstruction = buildSystemInstruction(params.voicePersona, mcpTools);

  const functionDeclarations: FunctionDeclaration[] = [
    ...mcpTools.map((tool) => ({
      name: tool.name,
      description: tool.description || `MCP tool from ${tool.serverId}`,
      parameters: jsonSchemaToGeminiSchema(tool.inputSchema) as unknown as FunctionDeclaration['parameters'],
    })),
    {
      name: 'present_webui',
      description: PRESENT_WEBUI_JSON_SCHEMA.description,
      parameters: jsonSchemaToGeminiSchema(
        PRESENT_WEBUI_JSON_SCHEMA
      ) as unknown as FunctionDeclaration['parameters'],
    },
  ];

  const contents: Content[] = [
    ...params.history.slice(-10).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    })),
    { role: 'user', parts: [{ text: params.prompt }] },
  ];

  const toolCalls: ToolExecutionLog[] = [];
  let webUi: WebUiPayload | undefined;
  let finalText = '';
  let activeModel: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite' = 'gemini-4-hydrogen';

  for (let step = 0; step < 6; step++) {
    let response;
    try {
      response = await withExponentialBackoff(
        () =>
          ai.models.generateContent({
            model: activeModel,
            contents,
            config: {
              systemInstruction,
              tools: [{ functionDeclarations }],
            },
          }),
        2,
        450
      );
    } catch (err) {
      if (activeModel === 'gemini-4-hydrogen' && isTransientModelError(err)) {
        activeModel = 'gemini-3.1-flash-lite';
        try {
          response = await withExponentialBackoff(
            () =>
              ai.models.generateContent({
                model: activeModel,
                contents,
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations }],
                },
              }),
            2,
            500
          );
        } catch (fallbackErr) {
          throw new Error(formatApiErrorMessage(fallbackErr));
        }
      } else {
        throw new Error(formatApiErrorMessage(err));
      }
    }

    const candidateContent = response.candidates?.[0]?.content;
    const calls = response.functionCalls;

    if (!calls || calls.length === 0) {
      finalText = (response.text || '').trim();
      break;
    }

    if (candidateContent) {
      contents.push(candidateContent);
    }

    const responseParts = [];
    for (const call of calls) {
      const fnName = call.name || '';
      const fnArgs = (call.args as Record<string, unknown>) || {};

      if (fnName === 'present_webui') {
        const parsedUi = parsePresentWebUiArgs(fnArgs);
        if (parsedUi) {
          webUi = parsedUi;
        }
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: parsedUi ? { rendered: parsedUi.kind, title: parsedUi.title } : { error: 'Invalid WebUI payload' },
          durationMs: 2,
          status: parsedUi ? 'ok' : 'error',
          timestamp: new Date().toISOString(),
        };
        toolCalls.push(uiLog);
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: uiLog.result as Record<string, unknown>,
          },
        });
      } else {
        const { log, parsedJson } = await mcpManager.callTool(fnName, fnArgs);
        toolCalls.push(log);
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response:
              typeof parsedJson === 'object' && parsedJson !== null
                ? (parsedJson as Record<string, unknown>)
                : { result: parsedJson },
          },
        });
      }
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  if (!finalText) {
    finalText = webUi
      ? `I have prepared the ${webUi.title} view for you.`
      : 'Task completed via MCP tools.';
  }

  return {
    text: finalText,
    engineUsed:
      activeModel === 'gemini-4-hydrogen'
        ? 'Gemini 4 + MCP Orchestrator'
        : 'Gemini 3.1 Flash Lite + MCP Orchestrator',
    toolCalls,
    webUi,
  };
}

async function runAnthropicApiTurn(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  voicePersona: VoicePersona;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured.');
  }

  const mcpTools = mcpManager.listAllTools();
  const system = buildSystemInstruction(params.voicePersona, mcpTools);
  const tools = [
    ...mcpTools.map((t) => ({
      name: t.name,
      description: t.description || `MCP tool from ${t.serverId}`,
      input_schema: t.inputSchema || { type: 'object', properties: {} },
    })),
    {
      name: 'present_webui',
      description: PRESENT_WEBUI_JSON_SCHEMA.description,
      input_schema: PRESENT_WEBUI_JSON_SCHEMA,
    },
  ];

  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
    ...params.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.text,
    })),
    { role: 'user', content: params.prompt },
  ];

  const toolCalls: ToolExecutionLog[] = [];
  let webUi: WebUiPayload | undefined;
  let finalText = '';

  for (let step = 0; step < 6; step++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
        max_tokens: 1500,
        system,
        tools,
        messages,
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      content: Array<{
        type: string;
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
    };

    const textBlocks = data.content.filter((b) => b.type === 'text' && b.text).map((b) => b.text!);
    const toolUses = data.content.filter((b) => b.type === 'tool_use');

    if (toolUses.length === 0) {
      finalText = textBlocks.join('\n').trim();
      break;
    }

    messages.push({ role: 'assistant', content: data.content });

    const toolResults = [];
    for (const tu of toolUses) {
      const fnName = tu.name || '';
      const fnArgs = tu.input || {};
      if (fnName === 'present_webui') {
        const parsedUi = parsePresentWebUiArgs(fnArgs);
        if (parsedUi) webUi = parsedUi;
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: parsedUi ? { rendered: parsedUi.kind } : { error: 'Invalid WebUI payload' },
          durationMs: 2,
          status: parsedUi ? 'ok' : 'error',
          timestamp: new Date().toISOString(),
        };
        toolCalls.push(uiLog);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: JSON.stringify(uiLog.result),
        });
      } else {
        const { log, parsedJson } = await mcpManager.callTool(fnName, fnArgs);
        toolCalls.push(log);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: JSON.stringify(parsedJson),
        });
      }
    }

    messages.push({ role: 'user', content: toolResults });
  }

  return {
    text: finalText || (webUi ? `Displayed ${webUi.title}.` : 'Done.'),
    engineUsed: 'Anthropic Claude API + MCP',
    toolCalls,
    webUi,
  };
}

async function runClaudeCodeCliTurn(params: {
  prompt: string;
  voicePersona: VoicePersona;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const mcpConfig = mcpManager.buildClaudeCodeMcpConfig(true);
  const tmpFile = path.join(os.tmpdir(), `jarvis-mcp-${Date.now()}.json`);
  await fs.writeFile(tmpFile, JSON.stringify(mcpConfig, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.chmod(tmpFile, 0o600).catch(() => undefined);

  const fullPrompt = [
    `System persona: ${params.voicePersona.systemPersonaHint}`,
    `Respond concisely for voice playback.`,
    `User request: ${params.prompt}`,
  ].join('\n\n');

  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        getClaudeBinary(),
        ['-p', fullPrompt, '--output-format', 'json', '--mcp-config', tmpFile],
        {
          shell: false,
          cwd: process.cwd(),
          env: process.env,
        }
      );

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('Claude Code CLI timed out after 45 seconds.'));
      }, 45_000);

      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Claude Code exited with status ${code}`));
        } else {
          resolve(stdout.trim());
        }
      });
    });

    let parsedText = output;
    try {
      const json = JSON.parse(output) as { result?: string; message?: string };
      parsedText = json.result || json.message || output;
    } catch {
      // keep raw stdout
    }

    return {
      text: parsedText,
      engineUsed: 'Claude Code CLI',
      toolCalls: [],
    };
  } finally {
    await fs.unlink(tmpFile).catch(() => undefined);
  }
}

async function runClaudeDockerOrBridgeTurn(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  voicePersona: VoicePersona;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const bridgeUrl = getValidatedBridgeUrl();
  const dockerContainer = getValidatedDockerContainer();
  const mcpConfig = mcpManager.buildClaudeCodeMcpConfig(true);

  if (bridgeUrl) {
    const serverConfigs = (mcpConfig as { mcpServers?: Record<string, { headers?: Record<string, string> }> }).mcpServers || {};
    const hasAuthorizationHeaders = Object.values(serverConfigs).some((server) =>
      Object.keys(server.headers || {}).some((header) => header.toLowerCase() === 'authorization')
    );
    if (hasAuthorizationHeaders && bridgeUrl.protocol !== 'https:') {
      throw new Error('Authenticated MCP credentials will not be forwarded to a non-HTTPS Claude Code bridge.');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const bridgeToken = process.env.CLAUDE_CODE_BRIDGE_TOKEN?.trim();
    if (bridgeToken) {
      headers.Authorization = `Bearer ${bridgeToken}`;
    }

    const res = await fetch(bridgeUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: params.prompt,
        systemPrompt: params.voicePersona.systemPersonaHint,
        history: params.history.slice(-10),
        mcpConfig,
      }),
    });

    if (!res.ok) {
      throw new Error(`Claude Code Bridge error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      text?: string;
      result?: string;
      message?: string;
      webUi?: WebUiPayload;
    };

    return {
      text: (data.text || data.result || data.message || 'Done.').trim(),
      engineUsed: 'Claude Code LAN Bridge',
      toolCalls: [],
      webUi: data.webUi,
    };
  }

  if (dockerContainer) {
    const fullPrompt = [
      `System persona: ${params.voicePersona.systemPersonaHint}`,
      `Respond concisely for voice playback.`,
      `User request: ${params.prompt}`,
    ].join('\n\n');

    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        'docker',
        ['exec', '-i', dockerContainer, 'claude', '-p', fullPrompt, '--output-format', 'json'],
        {
          shell: false,
          env: process.env,
        }
      );

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('Claude Code Docker exec timed out after 45 seconds.'));
      }, 45_000);

      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderr.trim() || `docker exec exited with status ${code}`));
        } else {
          resolve(stdout.trim());
        }
      });
    });

    let parsedText = output;
    try {
      const json = JSON.parse(output) as { result?: string; message?: string };
      parsedText = json.result || json.message || output;
    } catch {
      // keep raw stdout
    }

    return {
      text: parsedText,
      engineUsed: `Claude Code Docker (${dockerContainer})`,
      toolCalls: [],
    };
  }

  throw new Error(
    'Neither CLAUDE_CODE_BRIDGE_URL nor CLAUDE_CODE_DOCKER_CONTAINER is configured.'
  );
}

async function runOpenRouterClaudeTurn(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  voicePersona: VoicePersona;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured in server secrets.');
  }
  const model = process.env.OPENROUTER_MODEL?.trim() || 'anthropic/claude-sonnet-4';
  const mcpTools = mcpManager.listAllTools();
  const systemInstruction = buildSystemInstruction(params.voicePersona, mcpTools);

  const tools = [
    ...mcpTools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || `MCP tool from ${t.serverId}`,
        parameters: t.inputSchema || { type: 'object', properties: {} },
      },
    })),
    {
      type: 'function',
      function: {
        name: 'present_webui',
        description: PRESENT_WEBUI_JSON_SCHEMA.description,
        parameters: PRESENT_WEBUI_JSON_SCHEMA,
      },
    },
  ];

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
    ...params.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.text,
    })),
    { role: 'user', content: params.prompt },
  ];

  const toolCalls: ToolExecutionLog[] = [];
  let webUi: WebUiPayload | undefined;
  let finalText = '';

  for (let step = 0; step < 6; step++) {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'Jarvis Command',
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenRouter API error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    if (!msg) break;

    const calls = msg.tool_calls || [];
    if (calls.length === 0) {
      finalText = (msg.content || '').trim();
      break;
    }

    messages.push({
      role: 'assistant',
      content: msg.content || null,
      tool_calls: calls,
    });

    for (const tc of calls) {
      const fnName = tc.function?.name || '';
      let fnArgs: Record<string, unknown> = {};
      try {
        fnArgs = JSON.parse(tc.function?.arguments || '{}') as Record<string, unknown>;
      } catch {
        fnArgs = {};
      }

      if (fnName === 'present_webui') {
        const parsedUi = parsePresentWebUiArgs(fnArgs);
        if (parsedUi) webUi = parsedUi;
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: parsedUi ? { rendered: parsedUi.kind } : { error: 'Invalid WebUI payload' },
          durationMs: 2,
          status: parsedUi ? 'ok' : 'error',
          timestamp: new Date().toISOString(),
        };
        toolCalls.push(uiLog);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(uiLog.result),
        });
      } else {
        const { log, parsedJson } = await mcpManager.callTool(fnName, fnArgs);
        toolCalls.push(log);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(parsedJson),
        });
      }
    }
  }

  return {
    text: finalText || (webUi ? `Displayed ${webUi.title}.` : 'Done.'),
    engineUsed: `OpenRouter (${model})`,
    toolCalls,
    webUi,
  };
}

export async function executeAssistantTurn(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  voicePersona: VoicePersona;
  preferredMode: EngineMode;
}): Promise<{
  text: string;
  engineUsed: string;
  toolCalls: ToolExecutionLog[];
  webUi?: WebUiPayload;
}> {
  const status = await getEngineStatus(params.preferredMode);

  if (params.preferredMode === 'claude-code-cli') {
    if (!status.claudeCliAvailable) {
      throw new Error(
        'Claude Code CLI (`claude`) was not found on this host PATH. Switch Agent Engine to OpenRouter, Claude Docker Bridge, or Auto.'
      );
    }
    return runClaudeCodeCliTurn(params);
  }

  if (params.preferredMode === 'claude-docker-bridge') {
    return runClaudeDockerOrBridgeTurn(params);
  }

  if (params.preferredMode === 'openrouter-claude') {
    return runOpenRouterClaudeTurn(params);
  }

  if (params.preferredMode === 'anthropic-api') {
    return runAnthropicApiTurn(params);
  }

  if (params.preferredMode === 'auto') {
    if (status.claudeCliAvailable) {
      try {
        return await runClaudeCodeCliTurn(params);
      } catch {
        // Fall through cleanly
      }
    }
    if (status.claudeBridgeConfigured || status.claudeDockerContainer) {
      try {
        return await runClaudeDockerOrBridgeTurn(params);
      } catch {
        // Fall through cleanly
      }
    }
    if (status.openRouterConfigured) {
      try {
        return await runOpenRouterClaudeTurn(params);
      } catch {
        // Fall through cleanly
      }
    }
    if (status.anthropicApiConfigured) {
      try {
        return await runAnthropicApiTurn(params);
      } catch {
        // Fall through cleanly
      }
    }
  }

  return runGeminiMcpTurn(params);
}
