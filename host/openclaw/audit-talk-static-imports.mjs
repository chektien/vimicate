// Audit-only. Parses modules without evaluating or importing them.
// node --experimental-vm-modules host/openclaw/audit-talk-static-imports.mjs DIST ENTRY...
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { talkConsultImportClosure } from './talk-consult-runtime.mjs';

const [root, ...entries] = process.argv.slice(2);
if (!root || !entries.length || typeof vm.SourceTextModule !== 'function') {
  throw new Error('Usage: node --experimental-vm-modules audit-talk-static-imports.mjs DIST ENTRY...');
}
const closure = await talkConsultImportClosure(await fs.realpath(root), entries, bytes => {
  const module = new vm.SourceTextModule(bytes.toString('utf8'));
  if (!Array.isArray(module.moduleRequests)) throw new Error('Node does not expose static module requests');
  return module.moduleRequests.map(request => request.specifier)
    .filter(specifier => specifier.startsWith('./') || specifier.startsWith('../'));
});
console.log(JSON.stringify({ files: closure.files, digest: closure.digest, paths: Object.keys(closure.hashes) }, null, 2));
