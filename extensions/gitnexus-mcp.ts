/**
 * GitNexus MCP Extension for pi
 *
 * Spawns `gitnexus mcp` as a persistent stdio subprocess, exposes GitNexus
 * tools as first-class pi tools, and adds helper commands for status/analyze.
 */

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

interface McpRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

interface McpResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface McpToolResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

class GitNexusMcpClient {
  private proc: ChildProcess | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: McpResponse) => void; reject: (e: Error) => void }>();
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  async ensureStarted(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.start();
    return this.initPromise;
  }

  private async start(): Promise<void> {
    const gitnexusBin = resolveGitnexusBin();
    this.proc = spawn(gitnexusBin, ['mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env }
    });

    this.proc.on('error', (err) => {
      this.rejectAll(new Error(`GitNexus MCP process error: ${err.message}`));
      this.proc = null;
      this.initialized = false;
      this.initPromise = null;
    });

    this.proc.on('exit', (code) => {
      this.rejectAll(new Error(`GitNexus MCP process exited (code ${code})`));
      this.proc = null;
      this.initialized = false;
      this.initPromise = null;
    });

    const rl = createInterface({ input: this.proc.stdout!, crlfDelay: Infinity });
    rl.on('line', (line) => {
      line = line.trim();
      if (!line) return;
      try {
        const msg = JSON.parse(line) as McpResponse;
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        pending.resolve(msg);
      } catch {
        // ignore non-JSON output
      }
    });

    await this.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: '@vcsoc/pi-gitnexus', version: '0.1.0' }
    });

    this.initialized = true;
  }

  private rpc(method: string, params?: unknown): Promise<McpResponse> {
    return new Promise((resolve, reject) => {
      if (!this.proc?.stdin) return reject(new Error('GitNexus MCP process not running'));
      const id = this.nextId++;
      const msg: McpRequest = { jsonrpc: '2.0', id, method, params };
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify(msg) + '\n');
    });
  }

  async callTool(name: string, args: Record<string, unknown>, cwd?: string): Promise<McpToolResult> {
    if (cwd && !isIndexed(cwd)) {
      return {
        content: [{ type: 'text', text: 'This project has not been indexed by GitNexus. Run `/gitnexus:analyze` or `gitnexus analyze` first.' }],
        isError: true
      };
    }
    await this.ensureStarted();
    const resp = await this.rpc('tools/call', { name, arguments: args });
    if (resp.error) {
      return { content: [{ type: 'text', text: `GitNexus error: ${resp.error.message}` }], isError: true };
    }
    return resp.result as McpToolResult;
  }

  shutdown(): void {
    this.rejectAll(new Error('GitNexus MCP client shut down'));
    try { this.proc?.kill(); } catch {}
    this.proc = null;
    this.initialized = false;
    this.initPromise = null;
  }

  private rejectAll(err: Error): void {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }
}

function resolveGitnexusBin(): string {
  try {
    const bin = execSync(process.platform === 'win32' ? 'where gitnexus' : 'which gitnexus', {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    }).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (bin) return bin;
  } catch {}
  return 'gitnexus';
}

function runGitNexus(command: string, cwd: string): string {
  return execSync(command, {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 60_000
  });
}

function isIndexed(cwd: string): boolean {
  try {
    const out = runGitNexus('gitnexus status', cwd);
    return /Indexed:/i.test(out);
  } catch {
    return false;
  }
}

function mcpResultToContent(result: McpToolResult): Array<{ type: 'text'; text: string }> {
  if (!result.content?.length) return [{ type: 'text', text: '(no output)' }];
  return result.content.filter((c) => c.type === 'text' && c.text).map((c) => ({ type: 'text', text: c.text! }));
}

function registerMcpTool(pi: ExtensionAPI, client: GitNexusMcpClient, spec: {
  name: string;
  label: string;
  description: string;
  promptSnippet: string;
  promptGuidelines?: string[];
  parameters: any;
  mcpName: string;
}) {
  pi.registerTool({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    promptSnippet: spec.promptSnippet,
    promptGuidelines: spec.promptGuidelines,
    parameters: spec.parameters,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const result = await client.callTool(spec.mcpName, params as Record<string, unknown>, ctx.cwd);
      return { content: mcpResultToContent(result), details: { isError: result.isError } };
    }
  });
}

export default async function gitnexusExtension(pi: ExtensionAPI): Promise<void> {
  const client = new GitNexusMcpClient();

  pi.on('session_start', async (_event, ctx) => {
    if (!ctx.hasUI) return;
    ctx.ui.notify('GitNexus package loaded. Use /gitnexus:status or /gitnexus:analyze to get started.', 'info');
    if (!isIndexed(ctx.cwd)) return;
    try {
      await client.ensureStarted();
    } catch {
      // non-fatal
    }
  });

  pi.on('session_shutdown', async () => {
    client.shutdown();
  });

  pi.registerCommand('gitnexus:status', {
    description: 'Run `gitnexus status` for the current project.',
    handler: async (_args, ctx) => {
      try {
        const output = runGitNexus('gitnexus status', ctx.cwd);
        ctx.ui.setEditorText(output.trim());
        ctx.ui.notify('Loaded GitNexus status into the editor.', 'info');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`GitNexus status failed: ${message}`, 'error');
      }
    }
  });

  pi.registerCommand('gitnexus:analyze', {
    description: 'Run `gitnexus analyze` for the current project.',
    handler: async (_args, ctx) => {
      try {
        ctx.ui.notify('Running gitnexus analyze...', 'info');
        const output = runGitNexus('gitnexus analyze', ctx.cwd);
        ctx.ui.setEditorText(output.trim());
        ctx.ui.notify('GitNexus analyze completed.', 'info');
        try {
          await client.ensureStarted();
        } catch {}
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`GitNexus analyze failed: ${message}`, 'error');
      }
    }
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_query',
    label: 'GitNexus: Query',
    description: 'Search the code knowledge graph for execution flows related to a concept. Returns processes ranked by relevance.',
    promptSnippet: 'Search the GitNexus knowledge graph for execution flows',
    parameters: Type.Object({
      query: Type.String({ description: 'Natural language or keyword search query' }),
      task_context: Type.Optional(Type.String({ description: 'What you are working on — helps ranking' })),
      goal: Type.Optional(Type.String({ description: 'What you want to find — helps ranking' })),
      limit: Type.Optional(Type.Number({ description: 'Max processes to return (default 5)', default: 5 })),
      include_content: Type.Optional(Type.Boolean({ description: 'Include full symbol source code (default false)', default: false }))
    }),
    mcpName: 'query'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_context',
    label: 'GitNexus: Context',
    description: '360-degree view of a single code symbol: callers, callees, processes, and file location.',
    promptSnippet: 'Get full context (callers, callees, processes) for a code symbol',
    parameters: Type.Object({
      name: Type.Optional(Type.String({ description: 'Symbol name' })),
      uid: Type.Optional(Type.String({ description: 'Direct symbol UID from prior tool results' })),
      file_path: Type.Optional(Type.String({ description: 'File path to disambiguate common names' })),
      kind: Type.Optional(Type.String({ description: 'Kind: Function, Class, Method, Interface, Constructor' })),
      include_content: Type.Optional(Type.Boolean({ description: 'Include full symbol source code (default false)', default: false }))
    }),
    mcpName: 'context'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_impact',
    label: 'GitNexus: Impact',
    description: 'Blast radius analysis for changing a symbol, including risk level and affected execution flows.',
    promptSnippet: 'Blast-radius analysis before modifying a function, class, or method',
    promptGuidelines: [
      'Use gitnexus_impact BEFORE editing any function, class, or method to assess the blast radius.',
      'If gitnexus_impact returns HIGH or CRITICAL risk, warn the user before proceeding with edits.'
    ],
    parameters: Type.Object({
      target: Type.String({ description: 'Name of function, class, or file to analyse' }),
      direction: Type.String({ description: "'upstream' or 'downstream'" }),
      target_uid: Type.Optional(Type.String({ description: 'Direct symbol UID for zero-ambiguity lookup' })),
      file_path: Type.Optional(Type.String({ description: 'File path to disambiguate common names' })),
      kind: Type.Optional(Type.String({ description: 'Kind: Function, Class, Method, Interface, Constructor' })),
      maxDepth: Type.Optional(Type.Number({ description: 'Max relationship depth (default 3)', default: 3 })),
      includeTests: Type.Optional(Type.Boolean({ description: 'Include test files (default false)', default: false }))
    }),
    mcpName: 'impact'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_detect_changes',
    label: 'GitNexus: Detect Changes',
    description: 'Map git diff hunks to indexed symbols and find affected execution flows.',
    promptSnippet: 'Analyse uncommitted git changes and identify affected execution flows',
    promptGuidelines: ['Use gitnexus_detect_changes before every commit to verify changes only affect expected symbols.'],
    parameters: Type.Object({
      scope: Type.Optional(Type.String({ description: "'unstaged', 'staged', 'all', or 'compare'", enum: ['unstaged', 'staged', 'all', 'compare'] })),
      base_ref: Type.Optional(Type.String({ description: "Branch/commit for 'compare' scope" }))
    }),
    mcpName: 'detect_changes'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_rename',
    label: 'GitNexus: Rename',
    description: 'Safe multi-file symbol rename using the knowledge graph.',
    promptSnippet: 'Safe multi-file symbol rename using the knowledge graph',
    promptGuidelines: ['Use gitnexus_rename instead of find-and-replace when renaming functions, classes, or methods.'],
    parameters: Type.Object({
      new_name: Type.String({ description: 'The new name for the symbol' }),
      symbol_name: Type.Optional(Type.String({ description: 'Current symbol name to rename' })),
      symbol_uid: Type.Optional(Type.String({ description: 'Direct symbol UID for zero-ambiguity' })),
      file_path: Type.Optional(Type.String({ description: 'File path to disambiguate symbol names' })),
      dry_run: Type.Optional(Type.Boolean({ description: 'Preview without modifying files (default true)', default: true }))
    }),
    mcpName: 'rename'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_cypher',
    label: 'GitNexus: Cypher',
    description: 'Execute a raw Cypher query against the GitNexus knowledge graph.',
    promptSnippet: 'Run a raw Cypher query against the code knowledge graph',
    parameters: Type.Object({ query: Type.String({ description: 'Cypher query to execute' }) }),
    mcpName: 'cypher'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_api_impact',
    label: 'GitNexus: API Impact',
    description: 'Pre-change impact report for an API route handler.',
    promptSnippet: 'Pre-change impact report for an API route handler',
    promptGuidelines: ['Use gitnexus_api_impact BEFORE modifying any API route handler to understand consumer blast radius.'],
    parameters: Type.Object({
      route: Type.Optional(Type.String({ description: 'Route path' })),
      file: Type.Optional(Type.String({ description: 'Handler file path' }))
    }),
    mcpName: 'api_impact'
  });

  registerMcpTool(pi, client, {
    name: 'gitnexus_list_repos',
    label: 'GitNexus: List Repos',
    description: 'List all repositories indexed by GitNexus, with stats and last-indexed date.',
    promptSnippet: 'List all GitNexus-indexed repositories',
    parameters: Type.Object({}),
    mcpName: 'list_repos'
  });
}
