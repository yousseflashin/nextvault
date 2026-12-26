#!/usr/bin/env node
/**
 * scripts/check-github-token.mjs
 *
 * Pre-flight GitHub token validator for NexVault releases.
 * Loads GITHUB_TOKEN / GH_TOKEN from --token=, environment, .env files, or .github_token,
 * then validates authentication, expiration, repo access, and release write permissions
 * against the GitHub API before any build or release step runs.
 *
 * Usage:
 *   node scripts/check-github-token.mjs
 *   node scripts/check-github-token.mjs --token=ghp_...
 *   npm run check:github-token
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import https from 'node:https';
import { ROOT, GITHUB_REPO } from './lib/release-common.mjs';

const log = (msg) => console.log(`[github-token] ${msg}`);
const warn = (msg) => console.warn(`[github-token] ⚠ ${msg}`);
const fail = (msg) => {
  console.error(`[github-token] ✖ ${msg}`);
  process.exit(1);
};

function maskToken(token) {
  if (!token || token.length < 10) return '***';
  const prefix = token.slice(0, 4);
  const suffix = token.slice(-4);
  return `${prefix}••••${suffix}`;
}

function parseEnvFile(filePath) {
  const vars = {};
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

export function resolveGitHubToken(argv = process.argv.slice(2)) {
  const tokenFlag = argv.find((a) => a.startsWith('--token='));
  if (tokenFlag) {
    const val = tokenFlag.slice('--token='.length).trim();
    if (val) return { token: val, source: '--token flag' };
  }

  if (process.env.GITHUB_TOKEN?.trim()) {
    return { token: process.env.GITHUB_TOKEN.trim(), source: 'env:GITHUB_TOKEN' };
  }
  if (process.env.GH_TOKEN?.trim()) {
    return { token: process.env.GH_TOKEN.trim(), source: 'env:GH_TOKEN' };
  }

  for (const file of ['.env', '.env.local', '.env.dev']) {
    const fullPath = join(ROOT, file);
    if (!existsSync(fullPath)) continue;
    try {
      const vars = parseEnvFile(fullPath);
      if (vars.GITHUB_TOKEN?.trim()) return { token: vars.GITHUB_TOKEN.trim(), source: `${file} (GITHUB_TOKEN)` };
      if (vars.GH_TOKEN?.trim()) return { token: vars.GH_TOKEN.trim(), source: `${file} (GH_TOKEN)` };
    } catch {}
  }

  const tokenFile = join(ROOT, '.github_token');
  if (existsSync(tokenFile)) {
    try {
      const val = readFileSync(tokenFile, 'utf8').trim();
      if (val) return { token: val, source: '.github_token' };
    } catch {}
  }

  return { token: null, source: null };
}

function githubApiGet(path, token) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.github.com',
        path,
        method: 'GET',
        timeout: 15000,
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': 'NexVault-Token-Checker',
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let data = null;
          try { data = raw ? JSON.parse(raw) : null; } catch {}
          resolve({ status: res.statusCode || 0, headers: res.headers, data, raw });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Request to api.github.com timed out after 15s'));
    });
    req.on('error', reject);
    req.end();
  });
}

export async function validateGitHubToken({ argv = process.argv.slice(2), repo = GITHUB_REPO, quiet = false } = {}) {
  const { token, source } = resolveGitHubToken(argv);

  if (!token) {
    return {
      ok: false,
      reason: 'missing',
      message: 'No GitHub token found. Set GITHUB_TOKEN in .env or environment, or pass --token=<token>.'
    };
  }

  if (/\s/.test(token)) {
    return {
      ok: false,
      reason: 'malformed',
      source,
      message: `Token from ${source} contains whitespace or newline characters.`
    };
  }

  if (!/^(ghp_|github_pat_|gho_|ghu_|ghs_)/.test(token) && !quiet) {
    warn(`Token from ${source} (${maskToken(token)}) does not start with a standard GitHub prefix (ghp_/github_pat_).`);
  }

  // 1. Verify authentication & identity
  let userRes;
  try {
    userRes = await githubApiGet('/user', token);
  } catch (err) {
    return {
      ok: false,
      reason: 'network',
      source,
      message: `Failed to reach GitHub API: ${err.message}`
    };
  }

  if (userRes.status === 401) {
    return {
      ok: false,
      reason: 'unauthorized',
      source,
      message: `GitHub rejected token from ${source} (${maskToken(token)}): 401 Unauthorized (token is invalid, revoked, or expired).`
    };
  }

  if (userRes.status !== 200) {
    return {
      ok: false,
      reason: 'api_error',
      source,
      message: `GitHub /user check failed with HTTP ${userRes.status}: ${userRes.data?.message || userRes.raw}`
    };
  }

  const login = userRes.data?.login || 'unknown';
  const scopesHeader = userRes.headers['x-oauth-scopes'];
  const scopes = typeof scopesHeader === 'string'
    ? scopesHeader.split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  const rateRemaining = userRes.headers['x-ratelimit-remaining'];

  // 2. Verify repository access & write/push permissions
  const repoRes = await githubApiGet(`/repos/${repo}`, token);
  if (repoRes.status === 404) {
    return {
      ok: false,
      reason: 'repo_not_found',
      source,
      login,
      message: `Token for @${login} cannot access repository "${repo}" (404). Check repo name or token repository permissions.`
    };
  }
  if (repoRes.status === 403) {
    return {
      ok: false,
      reason: 'forbidden',
      source,
      login,
      message: `Token for @${login} is forbidden from accessing "${repo}" (403): ${repoRes.data?.message || ''}`
    };
  }
  if (repoRes.status !== 200) {
    return {
      ok: false,
      reason: 'repo_error',
      source,
      login,
      message: `GitHub /repos/${repo} check failed with HTTP ${repoRes.status}: ${repoRes.data?.message || repoRes.raw}`
    };
  }

  const perms = repoRes.data?.permissions || {};
  const canPush = Boolean(perms.push || perms.admin || perms.maintain);
  if (!canPush) {
    return {
      ok: false,
      reason: 'insufficient_permissions',
      source,
      login,
      scopes,
      message: `Token for @${login} has read-only access to "${repo}". Publishing releases requires "repo" scope (classic PAT) or "Contents: Read and write" (fine-grained PAT).`
    };
  }

  // If classic PAT, check that `repo` or `public_repo` scope is present
  if (scopes !== null && !scopes.includes('repo') && !scopes.includes('public_repo')) {
    return {
      ok: false,
      reason: 'missing_scope',
      source,
      login,
      scopes,
      message: `Classic token for @${login} is missing "repo" (or "public_repo") scope. Current scopes: [${scopes.join(', ') || 'none'}].`
    };
  }

  // 3. Verify Releases endpoint access
  const relRes = await githubApiGet(`/repos/${repo}/releases?per_page=1`, token);
  if (relRes.status !== 200) {
    return {
      ok: false,
      reason: 'releases_error',
      source,
      login,
      message: `Token for @${login} could not read Releases for "${repo}" (HTTP ${relRes.status}): ${relRes.data?.message || relRes.raw}`
    };
  }

  return {
    ok: true,
    source,
    masked: maskToken(token),
    login,
    repo,
    scopes,
    rateRemaining: rateRemaining ? Number(rateRemaining) : null,
    permissions: perms
  };
}

// CLI entry point
const isMain = process.argv[1] && process.argv[1].endsWith('check-github-token.mjs');
if (isMain) {
  const result = await validateGitHubToken();
  if (!result.ok) {
    fail(result.message);
  }
  const scopeInfo = result.scopes !== null
    ? `scopes: [${result.scopes.join(', ') || 'none'}]`
    : 'fine-grained PAT (Contents write verified)';
  log(`✓ Token valid (${result.masked} from ${result.source})`);
  log(`✓ Authenticated as @${result.login} with write access to ${result.repo}`);
  log(`✓ ${scopeInfo}${result.rateRemaining !== null ? ` · rate limit remaining: ${result.rateRemaining}` : ''}`);
}
