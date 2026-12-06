// The function-hook host supplies these APIs at runtime. Declare the subset
// used by this plugin and its tests for the standalone TypeScript check.
declare namespace JSX {
  type Element = object;
  interface ElementChildrenAttribute {
    children: unknown;
  }
}

declare module "claude-code" {
  export interface SessionInfo {
    platform?: "linux" | "macos" | "windows" | "wsl" | "unknown";
    isHosted?: boolean;
    isWorkspaceRemote?: boolean;
  }

  export interface Timer {
    cancel(): void;
  }

  type Surface = "terminal" | "desktop";
  type RunOptions = {
    env?: Record<string, string>;
    timeoutMs?: number;
    cwd?: string;
  };
  type RenderProps = { hint?: string; tail?: string; [name: string]: unknown };
  type RenderEvent = {
    surface: Surface;
    component: "PromptHint" | "Pane";
    requestId?: string;
    props: RenderProps;
  };

  export interface EngineInterface {
    session: {
      id(): Promise<string | undefined>;
      cwd(): Promise<string | undefined>;
      info(): Promise<SessionInfo>;
      surfaces(): Promise<readonly Surface[]>;
    };
    env: { get(name: string): Promise<string | undefined> };
    process: {
      run(
        argv: readonly string[],
        options?: RunOptions,
      ): Promise<{
        exitCode: number;
        stdout: string;
        stderr: string;
        isStdoutTruncated: boolean;
        isStderrTruncated: boolean;
      }>;
    };
    clock: {
      every(ms: number, callback: () => void): Timer;
      after(ms: number, callback: () => void): Timer;
    };
    command: {
      register(command: {
        name: string;
        description: string;
        immediate: boolean;
      }): Promise<unknown>;
    };
    ui: {
      invalidate(event: "ui.render"): void;
      open(options: {
        id: string;
        title: string;
        focus: boolean;
        closeOnEscape: boolean;
      }): Promise<{ isPlaced: boolean }>;
      resolve(event: RenderEvent): {
        Box(props: {
          key?: string;
          flexDirection: "column";
          children?: unknown;
        }): JSX.Element;
        Text(props: { children?: unknown }): JSX.Element;
        Button(props: {
          key: string;
          label: string;
          hotkey?: string;
          onPress(): void;
        }): JSX.Element;
      };
    };
  }

  interface HookEvents {
    "session.start": {
      cwd: string;
      surface: Surface | null;
      isInteractive: boolean;
    };
    "session.attach": { clientId?: string; surface: Surface };
    "session.detach": { surface: Surface };
    "session.end": {
      reason: string;
      sessionId: string;
      resume?: { id: string };
    };
    "session.load": { id?: string };
    "session.cwd": object;
    "session.id": object;
    "session.info": object;
    "command.register": { name: string };
    "command.run": {
      command: string;
      args: string;
      origin: { kind: "composer" };
      presentation: { isFullscreen: boolean; columns: number };
    };
    "process.run": { argv: readonly string[] };
    "ui.open": { id: string };
    "ui.close": { id: string };
    "ui.render": RenderEvent;
  }

  type Handler<Event> = (
    engine: EngineInterface,
    event: Event,
    next: (event: Event) => Promise<unknown>,
  ) => unknown;
  type Matcher<Event> = {
    [Key in keyof Event]?: Event[Key] | readonly Event[Key][];
  };

  export interface On {
    <Name extends keyof HookEvents>(
      name: Name,
      handler: Handler<HookEvents[Name]>,
    ): void;
    <Name extends keyof HookEvents>(
      name: Name,
      matcher: Matcher<HookEvents[Name]>,
      handler: Handler<HookEvents[Name]>,
    ): void;
  }

  export type Register = (on: On) => void;

  export interface TestHost
    extends Omit<EngineInterface, "session" | "command" | "ui"> {
    session: EngineInterface["session"] & {
      start(event: HookEvents["session.start"]): Promise<unknown>;
      attach(event: HookEvents["session.attach"]): Promise<unknown>;
      end(event: HookEvents["session.end"]): Promise<unknown>;
      load(event: HookEvents["session.load"]): Promise<unknown>;
    };
    command: EngineInterface["command"] & {
      run(event: HookEvents["command.run"]): Promise<unknown>;
    };
    ui: EngineInterface["ui"] & {
      mount(event: RenderEvent & { plugin: string }): Promise<{
        find(query: {
          key?: string;
          type?: string;
          text?: string | RegExp;
        }): Promise<{ text?: string } | undefined>;
        press(query: { key: string }): Promise<void>;
        unmount(): Promise<void>;
      }>;
    };
  }
}

declare module "claude-code/testing" {
  import type { On, TestHost } from "claude-code";

  export const expect: typeof import("bun:test").expect;
  export function test(
    name: string,
    run: (host: TestHost, on: On) => Promise<void>,
  ): void;
  export const mock: {
    env(on: On, values: Record<string, string>): void;
    clock(on: On): {
      advance(ms: number): Promise<void>;
      settle(): Promise<void>;
      sleep(ms: number): Promise<void>;
    };
  };
}
