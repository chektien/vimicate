#!/usr/bin/env node
/**
 * ACP stdio proxy that keeps an agent's file citations as plain Markdown links.
 *
 * Usage: acp-file-link-proxy.mjs -- <agent command> [args...]
 *
 * Antigravity cites files as `[AppShell.tsx](file:///abs/path/AppShell.tsx#L3-L9)`.
 * OpenClaw reads any Markdown link with a `file:` target in a reply as a request
 * to attach that file (src/media/parse-output.ts), so a review that cites forty
 * files loses every file name from its prose and gains forty attachments.
 *
 * The proxy rewrites only the link target, in `agent_message_chunk` and
 * `agent_thought_chunk` text, from `file:///abs/path` to `/abs/path`. The label,
 * the fragment and every other byte are unchanged, and the result is still a
 * link that Vimicate and the Control UI open as a local file. Images, fenced
 * code and inline code are left alone. Everything else on the wire passes
 * through untouched in both directions.
 */
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const REWRITTEN_UPDATES = new Set(['agent_message_chunk', 'agent_thought_chunk']);
const LOCALHOST = 'localhost/';

/**
 * Decide how much of a `file:` target prefix to drop. `rest` is the text after
 * `file:`. Returns the number of characters of `rest` to drop, or -1 when the
 * text ends before the form of the target is known.
 */
function schemeTailLength(rest) {
  if (rest === '' || rest === '/') return -1;
  if (rest[0] !== '/' || rest[1] !== '/') return 0; // file:relative, file:/abs
  const after = rest.slice(2);
  if (after === '') return -1;
  if (after[0] === '/') return 2; // file:///abs
  const lower = after.slice(0, LOCALHOST.length).toLowerCase();
  if (lower === LOCALHOST) return 2 + LOCALHOST.length - 1; // file://localhost/abs
  if (lower.length < LOCALHOST.length && LOCALHOST.startsWith(lower)) return -1;
  return 2; // file://relative, as Antigravity writes in its reasoning
}

/** Streaming rewriter for one text stream. Chunk boundaries may fall anywhere. */
export class FileLinkRewriter {
  #held = '';
  #lineHead = '';
  #lineStart = true;
  #fence = null;
  #inlineCode = 0;
  #backtickRun = 0;
  #brackets = [];
  #closed = null;
  #previous = '';

  /** Feed a chunk and get back the text that is safe to emit now. */
  push(text) {
    return this.#run(this.#held + text, false);
  }

  /** Emit whatever is still held, for example at the end of a turn. */
  flush() {
    return this.#run(this.#held, true);
  }

  #run(buffer, final) {
    this.#held = '';
    let out = '';
    let index = 0;
    while (index < buffer.length) {
      const char = buffer[index];
      if (char !== '`') this.#settleBackticks();
      if (char === ']' && !this.#fence && !this.#inlineCode) {
        const step = this.#closeBracket(buffer, index, final);
        if (!step) {
          this.#held = buffer.slice(index);
          return out;
        }
        out += step.text;
        index = step.next;
        continue;
      }
      this.#observe(char);
      out += char;
      index += 1;
    }
    return out;
  }

  /** Handle `]`, rewriting a following `(file:...` target when it closes a link label. */
  #closeBracket(buffer, index, final) {
    const opened = this.#brackets.pop();
    const match = /^\]\([ \t]*<?/.exec(buffer.slice(index, index + 64));
    if (!match) {
      // `]` alone at the end of the buffer may still be followed by `(`.
      if (!final && index + 1 === buffer.length) return this.#rewind(opened);
      return this.#plain(']', index + 1);
    }
    const targetStart = index + match[0].length;
    const target = buffer.slice(targetStart, targetStart + 5);
    if (!final && target.length < 5 && 'file:'.startsWith(target.toLowerCase())) return this.#rewind(opened);
    if (target.toLowerCase() !== 'file:' || !opened || opened.image) return this.#plain(']', index + 1);
    const drop = schemeTailLength(buffer.slice(targetStart + 5, targetStart + 5 + 2 + LOCALHOST.length));
    // An unfinished target released early is left exactly as the agent wrote it.
    if (drop < 0) return final ? this.#plain(']', index + 1) : this.#rewind(opened);
    return this.#plain(match[0], targetStart + 5 + drop);
  }

  #plain(text, next) {
    for (const char of text) this.#observe(char);
    return { text, next };
  }

  /** Undo the bracket pop so the held `]` is processed again with more input. */
  #rewind(opened) {
    if (opened) this.#brackets.push(opened);
    return null;
  }

  #observe(char) {
    if (char === '`') {
      this.#backtickRun += 1;
    } else {
      this.#settleBackticks();
    }
    if (char === '\n' || char === '\r') {
      this.#endLine();
    } else {
      if (this.#lineHead.length < 16) this.#lineHead += char;
      if (!this.#fence && !this.#inlineCode && char === '[') this.#brackets.push({ image: this.#previous === '!' });
    }
    this.#previous = char;
  }

  /** A run of backticks opens inline code, or closes it when the lengths match. */
  #settleBackticks() {
    if (!this.#backtickRun) return;
    const run = this.#backtickRun;
    this.#backtickRun = 0;
    if (this.#fence) return;
    if (!this.#inlineCode) this.#inlineCode = run;
    else if (this.#inlineCode === run) this.#inlineCode = 0;
  }

  #endLine() {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(this.#lineHead);
    if (fence) {
      const marker = fence[1];
      if (!this.#fence) this.#fence = { char: marker[0], length: marker.length };
      else if (marker[0] === this.#fence.char && marker.length >= this.#fence.length && /^ {0,3}[`~]+\s*$/.test(this.#lineHead)) this.#fence = null;
    }
    this.#lineHead = '';
    this.#inlineCode = 0;
    this.#brackets = [];
  }
}

/** Rewrite a complete text in one call. */
export function rewriteFileLinks(text) {
  const rewriter = new FileLinkRewriter();
  return rewriter.push(text) + rewriter.flush();
}

/**
 * Rewrites agent-to-client JSON-RPC lines. `handle(line)` returns the lines to
 * forward in order. Held text is released as a synthetic chunk before any
 * message that is not a chunk of the same stream, so ordering is preserved.
 */
export class AcpFileLinkFilter {
  #streams = new Map();

  handle(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return [...this.#flushAll(), line];
    }
    // A response ends a request, normally the prompt turn. Start the next turn clean.
    if (message && message.method === undefined && message.id !== undefined) {
      const lines = this.#flushAll();
      this.#streams.clear();
      return [...lines, line];
    }
    const update = message?.method === 'session/update' ? message.params?.update : undefined;
    const kind = update?.sessionUpdate;
    const content = update?.content;
    if (!REWRITTEN_UPDATES.has(kind) || content?.type !== 'text' || typeof content.text !== 'string') {
      return [...this.#flushAll(), line];
    }
    const sessionId = message.params.sessionId;
    const key = `${sessionId}\u0000${kind}`;
    const lines = this.#flushAll(key);
    let stream = this.#streams.get(key);
    if (!stream) {
      stream = { rewriter: new FileLinkRewriter(), sessionId, kind };
      this.#streams.set(key, stream);
    }
    const text = stream.rewriter.push(content.text);
    if (text === content.text) return [...lines, line];
    if (text === '') return lines;
    return [...lines, JSON.stringify({ ...message, params: { ...message.params, update: { ...update, content: { ...content, text } } } })];
  }

  /** Release every held tail. Call at the end of input. */
  end() {
    return this.#flushAll();
  }

  #flushAll(exceptKey) {
    const lines = [];
    for (const [key, stream] of this.#streams) {
      if (key === exceptKey) continue;
      const text = stream.rewriter.flush();
      if (!text) continue;
      lines.push(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: stream.sessionId, update: { sessionUpdate: stream.kind, content: { type: 'text', text } } },
      }));
    }
    return lines;
  }
}

function main(argv) {
  const separator = argv.indexOf('--');
  const command = separator >= 0 ? argv.slice(separator + 1) : argv;
  if (command.length === 0) {
    process.stderr.write('usage: acp-file-link-proxy.mjs -- <agent command> [args...]\n');
    process.exit(64);
  }
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });
  const filter = new AcpFileLinkFilter();
  const write = lines => { for (const line of lines) process.stdout.write(`${line}\n`); };

  process.stdin.pipe(child.stdin);
  child.stdin.on('error', () => {});
  process.stdout.on('error', () => child.kill('SIGTERM'));

  const reader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  reader.on('line', line => write(filter.handle(line)));
  reader.on('close', () => write(filter.end()));

  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  child.on('error', error => {
    process.stderr.write(`acp-file-link-proxy: cannot start ${command[0]}: ${error.message}\n`);
    process.exit(127);
  });
  let exitCode;
  let drained = false;
  const finish = () => { if (drained && exitCode !== undefined) process.stdout.write('', () => process.exit(exitCode)); };
  reader.on('close', () => { drained = true; finish(); });
  child.on('exit', (code, signal) => { exitCode = signal ? 1 : code ?? 0; finish(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
