export type SessionSource = 'claude-vscode' | 'cli' | 'claude-desktop' | 'unknown';

export interface SessionSummary {
  sessionId: string;
  projectDirName: string;
  cwd: string;
  projectName: string;
  source: SessionSource;
  title: string;
  firstPrompt: string;
  lastPrompt: string;
  model: string | null;
  gitBranch: string | null;
  createdAt: number;
  updatedAt: number;
  fileSize: number;
  messageCount: number;
  hasSubagents: boolean;
  accountId?: string;
  accountName?: string;
}

export interface ProjectSummary {
  projectDirName: string;
  cwd: string;
  name: string;
  sessionCount: number;
  vscodeCount: number;
  cliCount: number;
  desktopCount: number;
  lastUpdatedAt: number;
}

export interface ThinkingBlock {
  type: 'thinking';
  thinking: string;
  durationMs?: number;
}

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: {
    content: string;
    isError: boolean;
  };
}

export type AssistantContentBlock = ThinkingBlock | TextBlock | ToolUseBlock;

export interface ContextTag {
  tag: string;
  content: string;
}

export interface ParsedMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  timestamp: number;
  model?: string;
  text?: string;
  contextTags?: ContextTag[];
  blocks?: AssistantContentBlock[];
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
  };
  isError?: boolean;
}

export interface SessionDetail {
  summary: SessionSummary;
  messages: ParsedMessage[];
  totalUsage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
  };
}

export interface ClaudeAuthStatus {
  loggedIn: boolean;
  authMethod: string;
  apiProvider: string;
  projectsDirectory?: string;
  configDirectory?: string;
  email?: string;
  orgName?: string;
  subscriptionType?: string;
  loginExpiresAt?: string | null;
  cliAvailable: boolean;
  cliVersion?: string;
  error?: string;
}

export interface ClaudeAccountInfo {
  id: string;
  name: string;
  configDir: string;
  isDefault: boolean;
  createdAt: number;
  auth: ClaudeAuthStatus;
}
