// 完整同步 out/ 目录到 GitHub（支持删除远端多余文件）
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GH = 'C:\\Program Files\\GitHub CLI\\gh.exe';
const REPO = 'duobirenxiong/tianjiu-online';
const ROOT = __dirname;

function gh(args, input) {
  const opts = { encoding: 'utf8', maxBuffer: 200 * 1024 * 1024 };
  if (input !== undefined) opts.input = input;
  return execFileSync(GH, args, opts);
}
function ghJson(args, input) {
  return JSON.parse(gh(args, input));
}

function listLocal(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listLocal(abs, rel));
    else out.push(rel);
  }
  return out;
}

async function main() {
  const ref = ghJson(['api', `repos/${REPO}/git/ref/heads/main`]);
  const baseCommit = ref.object.sha;
  const baseTree = ghJson(['api', `repos/${REPO}/git/commits/${baseCommit}`]).tree.sha;
  console.log('base:', baseCommit);

  const full = ghJson(['api', `repos/${REPO}/git/trees/${baseTree}?recursive=1`]);
  const remoteOut = full.tree
    .filter((t) => t.path.startsWith('out/') && t.type === 'blob')
    .map((t) => t.path);

  const localOut = listLocal(path.join(ROOT, 'out')).map((p) => 'out/' + p);
  console.log(`remote out: ${remoteOut.length}, local out: ${localOut.length}`);

  const toDelete = remoteOut.filter((p) => !localOut.includes(p));
  const toAdd = localOut.filter((p) => !remoteOut.includes(p));
  console.log('delete:', toDelete.length, 'add:', toAdd.length);

  const treeEntries = [];
  for (const rel of toDelete) {
    // sha: null 表示删除该文件
    treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null });
  }
  for (const rel of toAdd) {
    const b64 = fs.readFileSync(path.join(ROOT, rel)).toString('base64');
    const blob = ghJson(
      ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/blobs`],
      JSON.stringify({ content: b64, encoding: 'base64' })
    );
    treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
    console.log('  +', rel);
  }

  if (!treeEntries.length) {
    console.log('out/ already in sync');
    return;
  }

  const tree = ghJson(
    ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/trees`],
    JSON.stringify({ base_tree: baseTree, tree: treeEntries })
  );

  const commit = ghJson(
    ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/commits`],
    JSON.stringify({
      message: process.env.COMMIT_MSG || 'update out/ build assets',
      tree: tree.sha,
      parents: [baseCommit],
    })
  );

  ghJson(
    ['api', '--method', 'PATCH', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/refs/heads/main`],
    JSON.stringify({ sha: commit.sha, force: false })
  );
  console.log('updated ->', commit.sha);
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  if (e.stdout) console.error(e.stdout.toString().slice(0, 600));
  if (e.stderr) console.error(e.stderr.toString().slice(0, 600));
  process.exit(1);
});
