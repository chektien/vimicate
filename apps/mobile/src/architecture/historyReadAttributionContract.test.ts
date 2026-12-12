// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { readFileSync, readdirSync, statSync } from 'node:fs';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Every Gateway history-family read carries its originating owner into the
// transport's aggregate counts (`:diagnostics`). A new caller, or one that
// stops naming its owner, must update this exact table.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** Top-level arguments of each call matching `pattern`, which must end at its opening parenthesis. */
function calls(pattern: RegExp) {
  const found: Record<string, string[][]> = {};
  for (const path of files('src')) {
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(pattern)) {
      const args: string[] = []; let depth = 0; let current = ''; let quote = '';
      for (let index = match.index + match[0].length; index < source.length; index += 1) {
        const char = source[index]!;
        if (quote) { current += char; if (char === quote && source[index - 1] !== '\\') quote = ''; continue; }
        if (char === "'" || char === '"' || char === '`') { quote = char; current += char; continue; }
        if ('([{'.includes(char)) depth += 1;
        if (')]}'.includes(char)) { if (depth === 0) { args.push(current.trim()); break; } depth -= 1; }
        if (char === ',' && depth === 0) { args.push(current.trim()); current = ''; continue; }
        current += char;
      }
      (found[path.replace(/^src\//, '')] ??= []).push(args.filter(Boolean).map(arg => arg.replace(/\s+/g, ' ')));
    }
  }
  return found;
}
const lastArguments = (pattern: RegExp) => Object.fromEntries(Object.entries(calls(pattern)).map(([path, list]) => [path, list.map(args => args.at(-1))]));

it('names an originating owner on every client history read', () => {
  expect(Object.values(calls(/\.history\(/g)).flat().every(args => args.length === 4)).toBe(true);
  expect(lastArguments(/\.history\(/g)).toEqual({
    'gateway/GatewayLab.tsx': ["'manual'"],
    'gateway/completedLatestHistoryPage.ts': ['origin'],
    'gateway/latestHistoryContinuity.ts': ['origin'],
    'gateway/latestHistoryLoading.ts': ['origin', "'latest'"],
    'gateway/loadVisibleNewerHistoryBatch.ts': ["'newerPaging'"],
    'gateway/loadVisibleOlderHistoryBatch.ts': ["'olderPaging'"],
    'gateway/presentationBoundedLatestHistory.ts': ['origin'],
  });
  // Discovery's pages count as `discovery` and its delta probes as `discoveryDelta` (OpenClawClient.discoveryHistory).
  expect(Object.fromEntries(Object.entries(calls(/\.discoveryHistory\(/g)).map(([path, list]) => [path, list.map(args => args[1])]))).toEqual({
    'gateway/useAsyncQuestionDiscovery.ts': ['{ limit: 80, offset, ...(toolResultMaxChars ? { toolResultMaxChars } : {}) }', '{ cursor }'],
  });
});

it('names the owner at each direct history-family request and narration transport', () => {
  expect(lastArguments(/\.request(?:<[^(]*>)?\((?=\s*'(?:chat\.history|vimicate\.narration\.page)')/g)).toEqual({
    // Final recovery's anchored read of a pending run's turn (OpenClawClient.anchoredHistory).
    'gateway/OpenClawClient.ts': ['origin', 'origin', "'finalRecovery'", 'origin'],
    'gateway/gatewayQueuedInput.ts': ["'queue'", "'queue'", "'queue'"],
  });
  expect(lastArguments(/client\.sharedNarrationRequest\(/g)).toEqual({ 'gateway/useGatewayHistory.ts': ['origin'] });
  expect(lastArguments(/hydrateSharedNarration\(/g)).toEqual({
    'gateway/latestHistoryLoading.ts': ['origin', "'latest'"],
    'gateway/useGatewayHistory.ts': ["'narration'"],
  });
});

it('propagates the owner of each latest-history load to its reads', () => {
  const loads = calls(/(?<!function )\bloadHistory\(/g);
  expect(Object.fromEntries(Object.entries(loads).flatMap(([path, list]) => {
    // The origin is the fifth argument. A sixth, when present, is the proof vouch (BUG-337).
    const named = list.filter(args => args.length === 5 || args.length === 6).map(args => args[4]);
    return named.length ? [[path, named]] : [];
  }))).toEqual({
    'gateway/latestHistoryLoading.ts': ['origin', 'origin', 'origin'],
    'gateway/useGatewayFinalAnswerRecovery.ts': ["'finalRecovery'", "'finalRecovery'"],
    'gateway/useGatewayRunMonitor.ts': ["'runCompletion'"],
  });
  const helpers = readFileSync('src/gateway/latestHistoryLoading.ts', 'utf8');
  expect(helpers.match(/latestReadInput\(sessionKey, ownsLatest, narration, (origin|'latest')\)/g)).toHaveLength(2);
  const read = readFileSync('src/gateway/latestHistoryRead.ts', 'utf8');
  expect(read).toContain('input.narration, input.context, input.origin,\n    { paged, limit, onNewestPage:');
  expect(read).toContain('input.projectionContext, input.origin);');
  expect(readFileSync('src/gateway/presentationBoundedLatestHistory.ts', 'utf8')).toContain('retainedRows, origin);');
});
