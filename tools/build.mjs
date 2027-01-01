import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import mo from 'motoko';
import core from 'motoko/packages/latest/core.json' with { type: 'json' };

// Keep compiler diagnostics readable even when the bundled runtime is minified.
process.on('uncaughtException', error => {
  console.error(error.message);
  process.exitCode = 1;
});
mo.loadPackage(core);
mkdirSync('build', { recursive: true });
function load(path) {
  mo.write(path, readFileSync(path, 'utf8'));
}
function build(name) {
  const source = 'src/' + name + '.mo';
  load(source);
  const diagnostics = mo.check(source);
  if (diagnostics.length) throw new Error(JSON.stringify(diagnostics, null, 2));
  const { wasm, candid } = mo.wasm(source, 'ic');
  const digest = createHash('sha256').update(wasm).digest();
  console.log(name, wasm.length, 'bytes', digest.toString('hex'));
  writeFileSync('build/' + name + '.wasm', wasm);
  writeFileSync('build/' + name + '.did', candid);
  return { wasm, digest };
}

// Generate this module in the compiler's virtual filesystem. The coordinator
// installs one exact store image. Callers cannot pass arbitrary Wasm.
const store = build('Store');
function literal(bytes) {
  return '"' + Buffer.from(bytes).toString('hex').replace(/../g, hex => '\\' + hex) + '"';
}
mo.write('src/Image.mo', 'module { public let wasm : Blob = ' + literal(store.wasm)
  + '; public let digest : Blob = ' + literal(store.digest) + ' }');
load('src/Policy.mo');
load('src/Pool.mo');
build('Coordinator');
for (const path of ['test/Policy.mo', 'test/Pool.mo']) {
  load(path);
  const checks = mo.run(path);
  if (checks.result.error || checks.stderr) throw new Error(checks.stderr || String(checks.result.error));
  console.log(path, 'passed.');
}
