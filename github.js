// Keeps a copy of your data in one private GitHub repository. Nothing here runs until you connect one in More.
// The words go in one small file. Each board picture is its own file, sent once, so a save stays small.
import { makeBackup } from './logic.js';

const FILE = 'daily-room.json';
const PROBLEMS = {
  401: 'GitHub did not accept the key. It may be mistyped or expired.',
  403: 'GitHub refused. The key needs "Contents: Read and write".',
  404: 'GitHub could not find that repository with this key.',
  409: 'GitHub was busy with another change. Please try again.',
};

async function call({ repo, token }, path, { method = 'GET', body, raw } = {}) {
  let answer;
  try {
    answer = await fetch(`https://api.github.com/repos/${repo}${path}`, { method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: `application/vnd.github${raw ? '.raw' : ''}+json` } });
  } catch { throw Object.assign(new Error('Could not reach GitHub. Your data is safe on this phone.'), { offline: true }); }
  if (!answer.ok) throw Object.assign(new Error(PROBLEMS[answer.status] || `GitHub answered with error ${answer.status}.`), { status: answer.status });
  return raw ? answer.text() : answer.json();
}

// Checked before every save, in case the repository was made public since.
async function look(account) {
  const repo = await call(account, '');
  if (repo.private !== true) throw new Error('That repository is public, so anyone could read your data. Make it private first.');
  let tree = [];
  try { ({ tree } = await call(account, `/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`)); } catch (error) { if (error.status !== 409) throw error; } // 409: still empty
  return { megabytes: repo.size / 1024, files: new Map(tree.map(f => [f.path, f.sha])) };
}

const base64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
// The name GitHub will give this exact content.
async function shaOf(bytes) {
  const all = new Uint8Array([...new TextEncoder().encode(`blob ${bytes.length}\0`), ...bytes]);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const put = (account, path, content, sha) => call(account, `/contents/${path}`, { method: 'PUT', body: { message: `Save ${path}`, content, ...(sha && { sha }) } });

// "remember" is told the new copy's name before it is sent: the iPhone may stop the app before GitHub's answer arrives.
export async function saveCopy(account, data, remember) {
  const { files, megabytes } = await look(account), there = files.get(FILE);
  if (there && !account.seen.includes(there)) throw Object.assign(new Error('GitHub has a copy that did not come from this app. Restore it, or replace it.'), { other: there });
  const board = [];
  for (const item of data.board) {
    if (!item.src) { board.push(item); continue; }
    const { src, ...rest } = item, [, type, content] = src.match(/^data:image\/(\w+);base64,(.+)$/);
    const name = item.id.replace(/[^\w-]/g, '_'), picture = `pictures/${name.slice(0, 2)}/${name}.${type}`; // GitHub advises at most 3,000 files in one folder
    if (!files.has(picture)) await put(account, picture, content);
    board.push({ ...rest, picture });
  }
  const bytes = new TextEncoder().encode(makeBackup({ ...data, board })), sha = await shaOf(bytes);
  await remember(sha);
  await put(account, FILE, base64(bytes), there);
  return { sha, megabytes };
}

// Returns the copy as an ordinary backup, so it goes through the same checks as a backup file.
export async function fetchCopy(account) {
  const { files } = await look(account), sha = files.get(FILE);
  if (!sha) throw new Error('There is no copy in that repository yet.');
  const copy = JSON.parse(await call(account, `/git/blobs/${sha}`, { raw: true }));
  for (const item of copy.board) {
    if (!item.picture) continue;
    if (!files.has(item.picture)) throw new Error('A picture is missing from GitHub. Nothing was changed.');
    const { content } = await call(account, `/git/blobs/${files.get(item.picture)}`);
    item.src = `data:image/${item.picture.split('.').pop()};base64,${content.replace(/\s/g, '')}`;
  }
  return { json: JSON.stringify(copy), sha };
}
