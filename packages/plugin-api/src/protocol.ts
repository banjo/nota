// The messages between the app (host) and a plugin's Worker, over the
// MessagePort the sandbox hands the Worker (docs/plugins.md).

/** The plugin calls the app: an API method with its arguments. */
export interface CallMessage {
  t: "call";
  id: number;
  m: string;
  a: unknown[];
}

/** The app's answer to a call, or the plugin's to a run. */
export type ReplyMessage =
  | { t: "reply"; id: number; ok: true; v?: unknown }
  | { t: "reply"; id: number; ok: false; e: { code: string; message: string } };

/** The app runs one of the plugin's commands. */
export interface RunMessage {
  t: "run";
  id: number;
  cmd: string;
  ctx: { notePath?: string };
}

/** The plugin's code ran; these are the commands it registered. */
export interface ReadyMessage {
  t: "ready";
  commands: string[];
  /** How long the plugin's top-level code took to run, in ms. */
  mainMs?: number;
}

/** Something happened that the plugin listens for (nota.events.on). */
export interface EventMessage {
  t: "event";
  name: string;
  data: unknown;
}

/** A line for the plugin's log (nota.log, console.*, uncaught errors). */
export interface LogMessage {
  t: "log";
  level: "info" | "warn" | "error";
  text: string;
}

/** The heartbeat: the host asks if the plugin is still answering. */
export interface PingMessage {
  t: "ping";
  id: number;
}

/** The bootstrap's answer to a ping (the plugin's code never sees either). */
export interface PongMessage {
  t: "pong";
  id: number;
}

export type PluginToHost = CallMessage | ReplyMessage | ReadyMessage | LogMessage | PongMessage;
export type HostToPlugin = ReplyMessage | RunMessage | EventMessage | PingMessage;

/** Error codes a call can reject with (the Error's name in the plugin). */
export type ErrorCode =
  | "PermissionDenied"
  | "InvalidArgument"
  | "NotFound"
  | "Conflict"
  | "TooLarge"
  | "RateLimited"
  | "UnknownMethod"
  | "UnknownCommand"
  | "NoCommand"
  | "Cancelled"
  | "NoEditor"
  | "TooMany"
  | "Stopped"
  | "Timeout"
  | "Failed";
