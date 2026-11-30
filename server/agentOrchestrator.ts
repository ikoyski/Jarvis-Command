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
  WebEmbedInspection,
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

interface OllamaSettings {
  localBaseUrl: string;
  localModel: string;
  cloudModel: string;
  apiKey: string;
  timeoutMs: number;
  localConfigured: boolean;
  cloudConfigured: boolean;
}

function getOllamaSettings(): OllamaSettings {
  const localBaseUrl = (process.env.OLLAMA_BASE_URL?.trim() || 'http://192.168.0.22:11434').replace(/\/+$/, '');
  const localModel = process.env.OLLAMA_LOCAL_MODEL?.trim() || process.env.OLLAMA_MODEL?.trim() || 'qwen3.5:2b';
  const cloudModel = process.env.OLLAMA_CLOUD_MODEL?.trim() || 'gemma4:31b';
  const apiKey = process.env.OLLAMA_API_KEY?.trim() || '';
  const configuredTimeout = Number(process.env.OLLAMA_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout >= 1000 ? Math.min(configuredTimeout, 600_000) : 120_000;
  let validLocalUrl = false;
  try {
    const parsed = new URL(localBaseUrl);
    validLocalUrl = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    validLocalUrl = false;
  }
  return { localBaseUrl, localModel, cloudModel, apiKey, timeoutMs, localConfigured: validLocalUrl && Boolean(localModel), cloudConfigured: Boolean(apiKey && cloudModel) };
}

export async function getEngineStatus(preferredMode: EngineMode): Promise<AgentEngineStatus> {
  const cli = await checkClaudeCli();
  const ollama = getOllamaSettings();
  const openRouterConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const openRouterModel = process.env.OPENROUTER_MODEL?.trim() || 'anthropic/claude-sonnet-4';
  const anthropicConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const geminiReady = isGeminiConfigured();
  const haUrlConfigured = Boolean(process.env.HOME_ASSISTANT_URL?.trim());
  const haTokenConfigured = Boolean(process.env.HOME_ASSISTANT_TOKEN?.trim());

  let effectiveEngine = 'Gemini 4 + MCP Orchestrator';
  if (preferredMode === 'claude-code-cli' && cli.available) {
    effectiveEngine = 'Claude Code CLI (' + cli.version + ')';
  } else if (preferredMode === 'ollama-local' && ollama.localConfigured) {
    effectiveEngine = 'Ollama Local (' + ollama.localModel + ')';
  } else if (preferredMode === 'ollama-cloud' && ollama.cloudConfigured) {
    effectiveEngine = 'Ollama Cloud (' + ollama.cloudModel + ')';
  } else if (preferredMode === 'openrouter-claude' && openRouterConfigured) {
    effectiveEngine = 'OpenRouter (' + openRouterModel + ')';
  } else if (preferredMode === 'anthropic-api' && anthropicConfigured) {
    effectiveEngine = 'Anthropic Claude API + MCP';
  } else if (preferredMode === 'auto') {
    if (cli.available) effectiveEngine = 'Claude Code CLI (' + cli.version + ')';
    else if (openRouterConfigured) effectiveEngine = 'OpenRouter (' + openRouterModel + ')';
    else if (ollama.localConfigured) effectiveEngine = 'Ollama Local (' + ollama.localModel + ')';
    else if (ollama.cloudConfigured) effectiveEngine = 'Ollama Cloud (' + ollama.cloudModel + ')';
    else if (anthropicConfigured) effectiveEngine = 'Anthropic Claude API + MCP';
  }

  return {
    preferredMode, effectiveEngine,
    claudeCliAvailable: cli.available,
    claudeCliVersion: cli.version,
    ollamaLocalConfigured: ollama.localConfigured,
    ollamaLocalBaseUrl: ollama.localBaseUrl,
    ollamaLocalModel: ollama.localModel,
    ollamaCloudConfigured: ollama.cloudConfigured,
    ollamaCloudModel: ollama.cloudModel,
    openRouterConfigured, openRouterModel,
    anthropicApiConfigured: anthropicConfigured,
    geminiConfigured: geminiReady,
    homeAssistantUrlConfigured: haUrlConfigured,
    homeAssistantTokenConfigured: haTokenConfigured,
    homeAssistantLiveConfigured: mcpManager.isLiveHomeAssistantConfigured(),
    mcpServerCount: mcpManager.listServers().filter((server) => server.status === 'connected').length,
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
    `For every webpage embed (not YouTube), you MUST call \`web_inspect_url\` on the exact URL immediately before \`present_webui\`. Never skip this check. Only call \`present_webui\` if inspection returns HTTP 2xx and \`iframeFriendly: true\`. If inspection blocks embedding or fails, do not attempt the iframe; explain the reason and offer to open the URL in a separate browser tab.`,
    `When the user requests a weather map or other provider map, prefer the provider's official widget/embed URL over its ordinary homepage or forecast page. Do not invent an embed URL; inspect the exact official URL before presenting it.`,
    `A successful \`present_webui\` response means the view was prepared and its HTTP embedding-header preflight passed; it does NOT prove that a cross-origin page rendered in the browser. Never claim that a webpage or map is visibly loaded unless that is independently confirmed.`,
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

type WebInspectionIndex = Map<string, WebEmbedInspection>;

function normalizeInspectedUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

function recordWebInspection(
  index: WebInspectionIndex,
  toolName: string,
  toolArgs: Record<string, unknown>,
  parsedResult: unknown,
  toolStatus: ToolExecutionLog['status']
): void {
  if (toolName !== 'web_inspect_url' || toolStatus !== 'ok' || !parsedResult || typeof parsedResult !== 'object') {
    return;
  }

  const result = parsedResult as Record<string, unknown>;
  const checkedUrl = normalizeInspectedUrl(result.requestedUrl ?? toolArgs.url);
  const finalUrl = normalizeInspectedUrl(result.url);
  const httpStatus = typeof result.status === 'number' ? result.status : 0;
  if (!checkedUrl || !finalUrl || !httpStatus) return;

  const inspection: WebEmbedInspection = {
    checkedUrl,
    finalUrl,
    httpStatus,
    pageTitle: typeof result.pageTitle === 'string' ? result.pageTitle : new URL(finalUrl).hostname,
    iframeFriendly: result.iframeFriendly === true && httpStatus >= 200 && httpStatus < 300,
    ...(typeof result.reason === 'string' ? { reason: result.reason } : {}),
  };

  index.set(checkedUrl, inspection);
  index.set(finalUrl, inspection);
}

function prepareWebUiPresentation(
  args: Record<string, unknown>,
  inspections: WebInspectionIndex
): {
  webUi?: WebUiPayload;
  result: Record<string, unknown>;
  status: ToolExecutionLog['status'];
} {
  const parsedUi = parsePresentWebUiArgs(args);
  if (!parsedUi) {
    return { result: { error: 'Invalid WebUI payload.' }, status: 'error' };
  }

  if (parsedUi.kind === 'web_embed' && parsedUi.embedMode === 'webpage') {
    const normalizedUrl = normalizeInspectedUrl(parsedUi.url);
    const inspection = normalizedUrl ? inspections.get(normalizedUrl) : undefined;

    if (!inspection) {
      return {
        result: {
          error: 'Webpage embedding was blocked because this exact URL has not passed web_inspect_url in the current request. Inspect it first, then retry present_webui.',
        },
        status: 'error',
      };
    }

    if (!inspection.iframeFriendly) {
      return {
        result: {
          error: inspection.reason || `Webpage embedding was blocked by the preflight check (HTTP ${inspection.httpStatus}). Offer the user the original URL in a separate browser tab instead.`,
          httpStatus: inspection.httpStatus,
          checkedUrl: inspection.checkedUrl,
        },
        status: 'error',
      };
    }

    const verifiedUi: WebUiPayload = {
      ...parsedUi,
      url: inspection.finalUrl,
      inspection,
    };
    return {
      webUi: verifiedUi,
      result: {
        prepared: verifiedUi.kind,
        title: verifiedUi.title,
        iframePreflight: 'passed',
        httpStatus: inspection.httpStatus,
        finalUrl: inspection.finalUrl,
        note: 'The HTTP embedding-header preflight passed; browser rendering of cross-origin content is not verified.',
      },
      status: 'ok',
    };
  }

  return {
    webUi: parsedUi,
    result: { prepared: parsedUi.kind, title: parsedUi.title },
    status: 'ok',
  };
}

function getPreparedWebUiText(webUi?: WebUiPayload): string {
  if (!webUi) return 'Done.';
  if (webUi.kind === 'web_embed' && webUi.embedMode === 'webpage') {
    return `Prepared ${webUi.title} for display after the HTTP embedding-header check passed. The browser's cross-origin rendering is not independently verified.`;
  }
  return `Prepared ${webUi.title} for display.`;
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
  const inspectedWebpages: WebInspectionIndex = new Map();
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
        const presentation = prepareWebUiPresentation(fnArgs, inspectedWebpages);
        const parsedUi = presentation.webUi;
        if (parsedUi) {
          webUi = parsedUi;
        }
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: presentation.result,
          durationMs: 2,
          status: presentation.status,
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
        recordWebInspection(inspectedWebpages, fnName, fnArgs, parsedJson, log.status);
        toolCalls.push(log);
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response:
              typeof parsedJson === 'object' &&
              parsedJson !== null &&
              !Array.isArray(parsedJson)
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
    finalText = webUi ? getPreparedWebUiText(webUi) : 'Task completed via MCP tools.';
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
  const inspectedWebpages: WebInspectionIndex = new Map();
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
        const presentation = prepareWebUiPresentation(fnArgs, inspectedWebpages);
        const parsedUi = presentation.webUi;
        if (parsedUi) webUi = parsedUi;
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: presentation.result,
          durationMs: 2,
          status: presentation.status,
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
        recordWebInspection(inspectedWebpages, fnName, fnArgs, parsedJson, log.status);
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
    text: finalText || getPreparedWebUiText(webUi),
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

async function runOllamaTurn(params: { prompt: string; history: Array<{ role: 'user' | 'assistant'; text: string }>; voicePersona: VoicePersona }, connection: 'local' | 'cloud'): Promise<{ text: string; engineUsed: string; toolCalls: ToolExecutionLog[]; webUi?: WebUiPayload }> {
  const settings = getOllamaSettings();
  const isCloud = connection === 'cloud';
  const model = isCloud ? settings.cloudModel : settings.localModel;
  const localBaseUrl = settings.localBaseUrl.replace(/\/+$/, '');
  const localApiBaseUrl = /\/api$/i.test(localBaseUrl) ? localBaseUrl : localBaseUrl + '/api';
  const baseUrl = isCloud ? 'https://ollama.com/api' : localApiBaseUrl;
  const endpoint = baseUrl.replace(/\/+$/, '') + '/chat';
  if (isCloud && !settings.apiKey) throw new Error('OLLAMA_API_KEY is required for direct Ollama Cloud access.');
  if (!isCloud && !settings.localConfigured) throw new Error('Configure a valid OLLAMA_BASE_URL and OLLAMA_LOCAL_MODEL.');
  const mcpTools = mcpManager.listAllTools();
  const systemInstruction = buildSystemInstruction(params.voicePersona, mcpTools);
  const tools = [
    ...mcpTools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description || ('MCP tool from ' + tool.serverId), parameters: tool.inputSchema || { type: 'object', properties: {} } } })),
    { type: 'function', function: { name: 'present_webui', description: PRESENT_WEBUI_JSON_SCHEMA.description, parameters: PRESENT_WEBUI_JSON_SCHEMA } },
  ];
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
    ...params.history.slice(-10).map((message) => ({ role: message.role, content: message.text })),
    { role: 'user', content: params.prompt },
  ];
  const toolCalls: ToolExecutionLog[] = [];
  const inspectedWebpages: WebInspectionIndex = new Map();
  let webUi: WebUiPayload | undefined;
  let finalText = '';
  for (let step = 0; step < 6; step++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), settings.timeoutMs);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(isCloud ? { Authorization: 'Bearer ' + settings.apiKey } : {}) },
        body: JSON.stringify({ model, messages, tools, stream: false, ...(isCloud ? {} : { keep_alive: process.env.OLLAMA_KEEP_ALIVE?.trim() || '30m' }) }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Ollama ' + (isCloud ? 'Cloud' : 'Local') + ' request timed out after ' + settings.timeoutMs + ' ms.');
      throw error;
    } finally { clearTimeout(timeout); }
    if (!response.ok) throw new Error('Ollama ' + (isCloud ? 'Cloud' : 'Local') + ' API error (' + response.status + '): ' + await response.text());
    const data = await response.json() as { message?: { role?: string; content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: Record<string, unknown> | string } }> } };
    const message = data.message;
    if (!message) throw new Error('Ollama returned an empty chat response.');
    const calls = message.tool_calls || [];
    if (calls.length === 0) { finalText = (message.content || '').trim(); break; }
    messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls) {
      const fnName = call.function?.name || '';
      const rawArgs = call.function?.arguments;
      let fnArgs: Record<string, unknown> = {};
      try { fnArgs = typeof rawArgs === 'string' ? JSON.parse(rawArgs) as Record<string, unknown> : (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}); } catch { fnArgs = {}; }
      let result: unknown;
      if (fnName === 'present_webui') {
        const presentation = prepareWebUiPresentation(fnArgs, inspectedWebpages);
        const parsedUi = presentation.webUi;
        if (parsedUi) webUi = parsedUi;
        const uiLog: ToolExecutionLog = {
          id: 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), serverId: 'webui-renderer', toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: presentation.result,
          durationMs: 2, status: presentation.status, timestamp: new Date().toISOString(),
        };
        toolCalls.push(uiLog); result = uiLog.result;
      } else {
        const toolResult = await mcpManager.callTool(fnName, fnArgs);
        recordWebInspection(inspectedWebpages, fnName, fnArgs, toolResult.parsedJson, toolResult.log.status);
        toolCalls.push(toolResult.log); result = toolResult.parsedJson;
      }
      messages.push({ role: 'tool', tool_name: fnName, content: typeof result === 'string' ? result : JSON.stringify(result ?? null) });
    }
  }
  return { text: finalText || (webUi ? 'Displayed ' + webUi.title + '.' : 'Done.'), engineUsed: isCloud ? 'Ollama Cloud (' + model + ')' : 'Ollama Local (' + model + ')', toolCalls, webUi };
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
  const inspectedWebpages: WebInspectionIndex = new Map();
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
        const presentation = prepareWebUiPresentation(fnArgs, inspectedWebpages);
        const parsedUi = presentation.webUi;
        if (parsedUi) webUi = parsedUi;
        const uiLog: ToolExecutionLog = {
          id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          serverId: 'webui-renderer',
          toolName: 'present_webui',
          args: { kind: fnArgs.kind, title: fnArgs.title },
          result: presentation.result,
          durationMs: 2,
          status: presentation.status,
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
        recordWebInspection(inspectedWebpages, fnName, fnArgs, parsedJson, log.status);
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
        'Claude Code CLI (`claude`) was not found on this host PATH. Switch Agent Engine to Ollama, OpenRouter, or Auto.'
      );
    }
    return runClaudeCodeCliTurn(params);
  }

  if (params.preferredMode === 'ollama-local') return runOllamaTurn(params, 'local');
  if (params.preferredMode === 'ollama-cloud') return runOllamaTurn(params, 'cloud');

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
    if (status.openRouterConfigured) {
      try {
        return await runOpenRouterClaudeTurn(params);
      } catch {
        // Fall through cleanly
      }
    }
    if (status.ollamaLocalConfigured) {
      try { return await runOllamaTurn(params, 'local'); } catch { /* Try Ollama Cloud next. */ }
    }
    if (status.ollamaCloudConfigured) {
      try { return await runOllamaTurn(params, 'cloud'); } catch { /* Fall through to other hosted providers. */ }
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
