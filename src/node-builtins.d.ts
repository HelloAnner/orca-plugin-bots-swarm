// Minimal built-in Node.js declarations so `tsc --noEmit` passes cleanly without npm install.

declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined
  }
  interface Process {
    env: ProcessEnv
    platform: string
    cwd(): string
  }
  interface ErrnoException extends Error {
    code?: string
  }
}

declare var process: NodeJS.Process

declare module 'node:os' {
  export function homedir(): string
  export function hostname(): string
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export function dirname(p: string): string
  export function basename(p: string, suffix?: string): string
  export function extname(p: string): string
  export function relative(from: string, to: string): string
  export function isAbsolute(p: string): boolean
  export const sep: string
}

declare module 'node:fs' {
  export interface Dirent {
    name: string
    isDirectory(): boolean
    isFile(): boolean
    isSymbolicLink(): boolean
  }
  export interface Stats {
    size: number
    mtimeMs: number
    isFile(): boolean
    isDirectory(): boolean
  }
  export function existsSync(path: string): boolean
  export function statSync(path: string): Stats
  export function accessSync(path: string, mode?: number): void
  export const constants: {
    F_OK: number
    R_OK: number
    W_OK: number
    X_OK: number
  }
}

declare module 'node:fs/promises' {
  import type { Dirent, Stats } from 'node:fs'
  export interface FileHandle {
    read(
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number | null
    ): Promise<{ bytesRead: number; buffer: Uint8Array }>
    stat(): Promise<Stats>
    close(): Promise<void>
  }
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readFile(path: string): Promise<Uint8Array>
  export function writeFile(path: string, data: string | Uint8Array, encoding?: 'utf8'): Promise<void>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readdir(path: string): Promise<string[]>
  export function stat(path: string): Promise<Stats>
  export function open(path: string, flags?: string): Promise<FileHandle>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function rename(oldPath: string, newPath: string): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
}

declare module 'node:child_process' {
  export interface ExecFileOptions {
    timeout?: number
    maxBuffer?: number
    cwd?: string
    env?: NodeJS.ProcessEnv
    killSignal?: string
  }
  export interface SpawnChildProcess {
    stdin: {
      write(data: string): void
      end(): void
      on?(event: 'error', listener: (err: Error) => void): void
    }
    stdout: { on(event: 'data', listener: (chunk: Uint8Array | string) => void): void }
    stderr: { on(event: 'data', listener: (chunk: Uint8Array | string) => void): void }
    on(event: 'error', listener: (err: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
    kill(signal?: string): boolean
  }
  export function spawn(
    command: string,
    args: readonly string[],
    options?: { stdio?: readonly string[] }
  ): SpawnChildProcess
  export function execFile(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (error: (Error & { code?: string | number; killed?: boolean }) | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:buffer' {
  export const Buffer: {
    alloc(size: number): Uint8Array & { toString(encoding?: 'utf8' | 'base64', start?: number, end?: number): string }
    from(data: Uint8Array | string, encoding?: 'utf8' | 'base64'): Uint8Array & {
      toString(encoding?: 'utf8' | 'base64', start?: number, end?: number): string
    }
  }
}
