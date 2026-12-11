// 用 gh api 的 Git Data API 同步文件到 GitHub（git push 不可用时使用）
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GH = 'C:\\Program Files\\GitHub CLI\\gh.exe';
const REPO = 'duobirenxiong/tianjiu-online';
const ROOT = __dirname;

function gh(args, input) {
  const opts = { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 };
  if (input !== undefined) {
    opts.input = input;
  }
  return execFileSync(GH, args, opts);
}

function ghJson(args, input) {
  return JSON.parse(gh(args, input));
}

const files = process.argv.slice(2);

async function main() {
  const ref = ghJson(['api', `repos/${REPO}/git/ref/heads/main`]);
  const baseCommit = ref.object.sha;
  console.log('base commit:', baseCommit);

  const baseCommitData = ghJson(['api', `repos/${REPO}/git/commits/${baseCommit}`]);
  const baseTree = baseCommitData.tree.sha;

  const treeEntries = [];
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      console.log('  skip (missing):', rel);
      continue;
    }
    const content = fs.readFileSync(abs);
    const b64 = content.toString('base64');
    const blob = ghJson(
      ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/blobs`],
      JSON.stringify({ content: b64, encoding: 'base64' })
    );
    treeEntries.push({
      path: rel.replace(/\\/g, '/'),
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
    console.log('  blob:', rel, blob.sha.slice(0, 8));
  }

  if (!treeEntries.length) {
    console.log('nothing to upload');
    return;
  }

  const tree = ghJson(
    ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/trees`],
    JSON.stringify({ base_tree: baseTree, tree: treeEntries })
  );
  console.log('new tree:', tree.sha);

  const msg = process.env.COMMIT_MSG || 'update';
  const commit = ghJson(
    ['api', '--method', 'POST', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/commits`],
    JSON.stringify({ message: msg, tree: tree.sha, parents: [baseCommit] })
  );
  console.log('new commit:', commit.sha);

  ghJson(
    ['api', '--method', 'PATCH', '-H', 'Content-Type: application/json', '--input', '-', `repos/${REPO}/git/refs/heads/main`],
    JSON.stringify({ sha: commit.sha, force: false })
  );
  console.log('ref updated ->', commit.sha);
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  if (e.stdout) console.error(e.stdout.toString().slice(0, 800));
  if (e.stderr) console.error(e.stderr.toString().slice(0, 800));
  process.exit(1);
});
