import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanup, ensureWorktree, preflight } from './workspace.mjs';

const url = 'https://github.com/DataDog/example/pull/17';
const head = 'a'.repeat(40);
const otherHead = 'b'.repeat(40);

function fixture(t, { fetched = head, owner = 'DataDog', dirty = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'pr-workspace-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const base = '/base';
  const worktree = join(temp, '.worktrees/example/pr-17-review');
  const calls = [];
  const git = async (cwd, ...args) => {
    calls.push([cwd, ...args]);
    switch (args[0]) {
      case 'remote': return args[1] === '-v'
        ? `origin\tgit@github.com:${owner}/example.git (fetch)\n`
        : `git@github.com:${owner}/example.git\n`;
      case 'fetch': return '';
      case 'rev-parse': return `${fetched}\n`;
      case 'update-ref': return '';
      case 'worktree':
        if (args[1] === 'list') return `worktree ${base}\0HEAD ${head}\0branch refs/heads/main\0\0worktree ${worktree}\0HEAD ${head}\0detached\0\0`;
        assert.deepEqual([cwd, ...args], [base, 'worktree', 'remove', '--', worktree]);
        return '';
      case 'status': return dirty ? '?? new-file\n' : '';
      default: throw new Error(`Unexpected Git command: ${args[0]}`);
    }
  };
  const collect = async () => ({ pr: { headRefOid: head } });
  return { git, collect, temp, base, worktree, calls };
}

test('preflight does not fetch when the actual collector cannot resolve a token', async (t) => {
  const { git, temp, base, calls } = fixture(t);
  const gh = join(temp, 'gh');
  writeFileSync(gh, '#!/bin/sh\nexit 1\n');
  chmodSync(gh, 0o755);
  const previous = process.env.PATH;
  process.env.PATH = `${temp}:${previous}`;
  t.after(() => { process.env.PATH = previous; });
  await assert.rejects(preflight({ url, base, remote: 'origin', git, temp }), /metadata unavailable/i);
  assert.ok(!calls.some(([, command]) => command === 'fetch'));
});

test('preflight isolates overlapping runs and does not use FETCH_HEAD', async (t) => {
  const { git, collect, temp, base, calls } = fixture(t);
  const input = { url, base, remote: 'origin', git, collect, temp };
  const results = await Promise.all([preflight(input), preflight(input)]);
  assert.notEqual(results[0].evidenceFile, results[1].evidenceFile);
  for (const { evidenceFile, headOid, scratchDir } of results) {
    assert.equal(JSON.parse(readFileSync(evidenceFile, 'utf8')).pr.headRefOid, head);
    assert.equal(headOid, head);
    assert.equal(statSync(evidenceFile).mode & 0o777, 0o600);
    assert.equal(statSync(scratchDir).mode & 0o777, 0o700);
  }
  const fetches = calls.filter(([, command]) => command === 'fetch');
  assert.equal(fetches.length, 2);
  assert.notEqual(fetches[0].at(-1), fetches[1].at(-1));
  assert.ok(fetches.every((args) => args.includes('--no-write-fetch-head')));
  assert.doesNotMatch(JSON.stringify(calls), /FETCH_HEAD/);
});

test('preflight fetches a PR ref from a local fixture and leaves no temporary ref', async (t) => {
  const { temp } = fixture(t);
  const upstream = join(temp, 'upstream');
  const base = join(temp, 'base');
  const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  run(temp, 'init', '--quiet', upstream);
  run(upstream, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'test');
  const headOid = run(upstream, 'rev-parse', 'HEAD').trim();
  run(upstream, 'update-ref', 'refs/pull/17/head', headOid);
  run(temp, 'init', '--quiet', base);
  run(base, 'remote', 'add', 'origin', upstream);
  const git = async (cwd, ...args) => args[0] === 'remote'
    ? 'https://github.com/DataDog/example.git\n'
    : run(cwd, ...args);
  const collect = async () => ({ pr: { headRefOid: headOid } });
  assert.equal((await preflight({ url, base, remote: 'origin', git, collect, temp })).headOid, headOid);
  assert.equal(run(base, 'cat-file', '-t', headOid).trim(), 'commit');
  assert.equal(run(base, 'for-each-ref', 'refs/pi-pr-validate'), '');
  assert.ok(!existsSync(join(base, '.git', 'FETCH_HEAD')));
});

test('preflight respects WORKTREES_ROOT for the review worktree path', async (t) => {
  const { git, collect, temp, base } = fixture(t);
  const customRoot = join(temp, 'custom-worktrees');
  const prev = process.env.WORKTREES_ROOT;
  process.env.WORKTREES_ROOT = customRoot;
  t.after(() => {
    if (prev === undefined) delete process.env.WORKTREES_ROOT;
    else process.env.WORKTREES_ROOT = prev;
  });
  const result = await preflight({ url, base, remote: 'origin', git, collect, temp });
  assert.equal(result.worktree, join(customRoot, 'example', 'pr-17-review'));
});

test('preflight reports a moved head without accessing a review worktree', async (t) => {
  const { git, collect, temp, base, calls } = fixture(t, { fetched: otherHead });
  await assert.rejects(preflight({ url, base, remote: 'origin', git, collect, temp }), new RegExp(`${head}.*${otherHead}`));
  assert.ok(!calls.some(([, command]) => command === 'worktree'));
});

test('cleanup removes only a clean, detached review worktree from its base', async (t) => {
  const { temp, worktree } = fixture(t);
  const base = join(temp, 'base');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  git('init', '--quiet', base);
  git('-C', base, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'test');
  git('-C', base, 'remote', 'add', 'origin', 'https://github.com/DataDog/example.git');
  git('-C', base, 'worktree', 'add', '--quiet', '--detach', worktree);
  assert.deepEqual(await cleanup({ url, root: join(temp, '.worktrees') }), { status: 'removed', worktree });
  assert.ok(existsSync(base));
  assert.ok(!existsSync(worktree));
});

for (const [name, options, error] of [
  ['same name under another owner', { owner: 'other' }, /does not match/],
  ['dirty worktree', { dirty: true }, /dirty/],
]) {
  test(`cleanup refuses ${name}`, async (t) => {
    const { git, temp, calls } = fixture(t, options);
    await assert.rejects(cleanup({ url, root: join(temp, '.worktrees'), git, physicalPath: (path) => path }), error);
    assert.ok(!calls.some(([, command, operation]) => command === 'worktree' && operation === 'remove'));
  });
}

async function reviewFixture(t) {
  const { temp } = fixture(t);
  const base = join(temp, 'base');
  const root = join(temp, '.worktrees');
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  git(temp, 'init', '--quiet', base);
  git(base, 'remote', 'add', 'origin', 'https://github.com/DataDog/example.git');
  writeFileSync(join(base, 'source.txt'), 'v1\n');
  git(base, 'add', '.');
  const commit = (message) => git(base, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-am', message, '--quiet');
  commit('first');
  const first = git(base, 'rev-parse', 'HEAD');
  writeFileSync(join(base, 'source.txt'), 'v2\n');
  commit('second');
  const second = git(base, 'rev-parse', 'HEAD');
  const input = { url, base, remote: 'origin', headOid: first, root };
  const { worktree } = await ensureWorktree(input);
  return { base, root, git, first, second, input, worktree };
}

for (const state of ['branch-attached', 'locked', 'prunable']) {
  test(`ensureWorktree refuses a ${state} registered path without changing it`, async (t) => {
    const { base, git, first, second, input, worktree } = await reviewFixture(t);
    if (state === 'branch-attached') git(worktree, 'checkout', '-b', 'review-branch');
    if (state === 'locked') git(base, 'worktree', 'lock', '--reason', 'retained review', worktree);
    const headFile = git(worktree, 'rev-parse', '--git-path', 'HEAD');
    if (state === 'prunable') rmSync(join(worktree, '.git'));
    const registration = git(base, 'worktree', 'list', '--porcelain');
    assert.match(registration, new RegExp(state === 'branch-attached' ? 'branch refs/heads/review-branch' : state));
    const savedHead = readFileSync(headFile, 'utf8');
    for (const headOid of [first, second]) {
      await assert.rejects(ensureWorktree({ ...input, headOid }), /registered, unlocked, detached/);
      assert.equal(git(base, 'rev-parse', 'HEAD'), second);
      assert.equal(readFileSync(headFile, 'utf8'), savedHead);
      assert.equal(readFileSync(join(worktree, 'source.txt'), 'utf8'), 'v1\n');
      assert.equal(git(base, 'worktree', 'list', '--porcelain'), registration);
    }
    assert.equal(existsSync(join(worktree, '.git')), state !== 'prunable');
  });
}

test('reproduction tests survive rejected reuse and cleanup with both HEADs unchanged', async (t) => {
  const { base, root, git, first, second, input, worktree } = await reviewFixture(t);
  const reproduction = join(worktree, 'reproduction.test.mjs');
  const content = 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n';
  writeFileSync(reproduction, content);
  for (const operation of [
    () => ensureWorktree({ ...input, headOid: second }),
    () => cleanup({ url, root }),
  ]) {
    await assert.rejects(operation(), /dirty/);
    assert.equal(readFileSync(reproduction, 'utf8'), content);
    assert.equal(git(base, 'rev-parse', 'HEAD'), second);
    assert.equal(git(worktree, 'rev-parse', 'HEAD'), first);
    assert.equal(git(worktree, 'status', '--porcelain'), '?? reproduction.test.mjs');
  }
});

test('ensureWorktree creates, reuses, updates, and rejects dirty review worktrees', async (t) => {
  const { temp } = fixture(t);
  const base = join(temp, 'base');
  const root = join(temp, '.worktrees');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  git('init', '--quiet', base);
  git('-C', base, 'remote', 'add', 'origin', 'https://github.com/DataDog/example.git');
  writeFileSync(join(base, 'a.txt'), 'v1\n');
  git('-C', base, 'add', 'a.txt');
  git('-C', base, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'c1');
  const sha1 = git('-C', base, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(base, 'a.txt'), 'v2\n');
  git('-C', base, 'add', 'a.txt');
  git('-C', base, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'c2');
  const sha2 = git('-C', base, 'rev-parse', 'HEAD').trim();

  const created = await ensureWorktree({ url, base, remote: 'origin', headOid: sha1, root });
  assert.equal(created.status, 'created');
  const reused = await ensureWorktree({ url, base, remote: 'origin', headOid: sha1, root });
  assert.equal(reused.status, 'reused');
  const updated = await ensureWorktree({ url, base, remote: 'origin', headOid: sha2, root });
  assert.equal(updated.status, 'updated');
  writeFileSync(join(updated.worktree, 'dirty.txt'), 'dirty\n');
  await assert.rejects(ensureWorktree({ url, base, remote: 'origin', headOid: sha2, root }), /dirty/);
});
