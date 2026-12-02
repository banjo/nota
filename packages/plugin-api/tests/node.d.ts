// Just what the tests use of Node, which has no types installed here.
declare module "node:fs" {
  export function readFileSync(path: URL | string, encoding: "utf8"): string;
  export function writeFileSync(path: URL | string, data: string): void;
  export function mkdirSync(path: URL | string, opts: { recursive: true }): void;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, opts: { recursive: true; force: true }): void;
  export function readdirSync(path: URL | string): string[];
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:child_process" {
  export function execFileSync(
    file: string,
    args: string[],
    opts: { encoding: "utf8"; cwd: string },
  ): string;
}
declare const process: { env: Record<string, string | undefined> };
