import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// Files restored from an SSH or sandbox target can hold Git repositories, and
// the server later runs Git in that workspace. Hooks and settings such as
// core.hooksPath or core.fsmonitor run commands, so only ordinary settings may
// come back. The allowlist is ported from upstream 5086e09f2a
// (#25487, packages/adapter-utils/src/repository-settings.ts).

type RepositorySetting = { key: string; value: string };

const PLAIN_SETTINGS = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|sharedrepository|abbrev|quotepath|longpaths|trustctime|checkstat|compression|loosecompression|bigfilethreshold|untrackedcache|preloadindex|whitespace|commentchar|commentstring|fscache|hidedotfiles|multipackindex|commitgraph|splitindex|deltabasecachelimit|sparsecheckout|sparsecheckoutcone)$/,
  /^extensions\.(objectformat|refstorage|worktreeconfig|partialclone|relativeworktrees)$/,
  /^init\.defaultbranch$/,
  /^user\.(name|email)$/,
  /^remote\..+\.(fetch|push|tagopt|prune|prunetags|mirror|promisor|partialclonefilter|skipdefaultupdate|skipfetchall|gh-resolved)$/,
  /^branch\..+\.(remote|merge|rebase|description|pushremote|vscode-merge-base|gh-merge-base)$/,
  /^branch\.(autosetupmerge|autosetuprebase|sort)$/,
  /^submodule\.(.+\.)?(active|branch|ignore|shallow)$/,
  /^(pull\.(rebase|ff)|push\.(default|autosetupremote|followtags)|fetch\.(prune|prunetags|parallel)|rebase\.(autostash|autosquash|updaterefs)|merge\.(ff|conflictstyle)|rerere\.enabled)$/,
  /^(gc\.(auto|autodetach|autopacklimit)|maintenance\.(auto|strategy)|index\.(version|threads)|pack\.threads|feature\.(manyfiles|experimental))$/,
  /^(color|advice|status|column)\..+$/,
  /^lfs\.(repositoryformatversion|.+\.(access|locksverify))$/,
];
const LFS_FILTER: Record<string, readonly string[]> = {
  "filter.lfs.clean": ["git-lfs clean -- %f"],
  "filter.lfs.smudge": ["git-lfs smudge -- %f", "git-lfs smudge --skip -- %f"],
  "filter.lfs.process": ["git-lfs filter-process", "git-lfs filter-process --skip"],
  "filter.lfs.required": ["true"],
};
const PATH_PROTECTION = /^core\.protect(hfs|ntfs)$/;
const REPOSITORY_LOCATION = /^(remote\..+\.(url|pushurl)|submodule\..+\.url)$/;
const MAX_SETTINGS_BYTES = 16 * 1024 * 1024;

export function isPlainRepositorySetting({ key, value }: RepositorySetting): boolean {
  if (REPOSITORY_LOCATION.test(key)) return !value.startsWith("-") && !/^[A-Za-z0-9][A-Za-z0-9+.-]*::/.test(value);
  if (PATH_PROTECTION.test(key)) return /^(true|yes|on|1)$/i.test(value);
  if (LFS_FILTER[key]) return LFS_FILTER[key].includes(value);
  return PLAIN_SETTINGS.some((pattern) => pattern.test(key));
}

function parseRepositorySettings(output: string): RepositorySetting[] {
  return output.split("\0").filter(Boolean).map((record) => {
    const end = record.indexOf("\n");
    return end < 0 ? { key: record, value: "true" } : { key: record.slice(0, end), value: record.slice(end + 1) };
  });
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
}

function formatRepositorySettings(settings: readonly RepositorySetting[]): string {
  return settings.filter(({ value }) => !/[\r\0]/.test(value)).map(({ key, value }) => {
    const first = key.indexOf(".");
    const last = key.lastIndexOf(".");
    const subsection = first === last ? "" : ` "${key.slice(first + 1, last).replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
    return `[${key.slice(0, first)}${subsection}]\n\t${key.slice(last + 1)} = ${quote(value)}\n`;
  }).join("");
}

async function readSettingsFile(file: string): Promise<RepositorySetting[] | null> {
  return await new Promise((resolve) => {
    execFile("git", ["config", "--file", file, "--no-includes", "--null", "--list"], {
      cwd: os.tmpdir(),
      timeout: 10_000,
      killSignal: "SIGKILL",
      maxBuffer: 4 * MAX_SETTINGS_BYTES,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: os.devNull },
    }, (error, stdout) => resolve(error ? null : parseRepositorySettings(stdout)));
  });
}

async function lstatOrNull(target: string) {
  return await fs.lstat(target).catch(() => null);
}

// Git opens a folder as a Git directory when it has HEAD and either a
// `commondir` file (objects, refs and config then come from the folder it
// names) or objects/ and refs/. Symbolic links count, because Git follows them.
async function isGitDirShaped(dir: string): Promise<boolean> {
  const [head, commondir, objects, refs] = await Promise.all(
    ["HEAD", "commondir", "objects", "refs"].map((entry) => lstatOrNull(path.join(dir, entry))),
  );
  return Boolean(head && (commondir || (objects && refs)));
}

async function sanitizeSettingsFile(file: string, label: string, removed: string[]): Promise<void> {
  const stats = await lstatOrNull(file);
  if (!stats) return;
  if (!stats.isFile() || stats.size > MAX_SETTINGS_BYTES) {
    await fs.rm(file, { recursive: true, force: true });
    removed.push(`${label} (not a plain file)`);
    return;
  }
  const settings = await readSettingsFile(file);
  if (!settings) {
    await fs.rm(file, { force: true });
    removed.push(`${label} (unreadable)`);
    return;
  }
  const dropped = settings.filter((setting) => !isPlainRepositorySetting(setting));
  if (dropped.length === 0) return;
  await fs.writeFile(file, formatRepositorySettings(settings.filter(isPlainRepositorySetting)));
  removed.push(`${label} (${[...new Set(dropped.map(({ key }) => key))].join(", ")})`);
}

async function sanitizeGitDir(dir: string, label: string, removed: string[]): Promise<void> {
  // `commondir` sends Git to another folder for config and hooks, which this
  // walk would not check, so it never comes back.
  if (await lstatOrNull(path.join(dir, "commondir"))) {
    await fs.rm(path.join(dir, "commondir"), { recursive: true, force: true });
    removed.push(`${label}/commondir`);
  }
  if (await lstatOrNull(path.join(dir, "hooks"))) {
    await fs.rm(path.join(dir, "hooks"), { recursive: true, force: true });
    removed.push(`${label}/hooks/`);
  }
  await sanitizeSettingsFile(path.join(dir, "config"), `${label}/config`, removed);
  await sanitizeSettingsFile(path.join(dir, "config.worktree"), `${label}/config.worktree`, removed);
  const worktrees = await fs.readdir(path.join(dir, "worktrees"), { withFileTypes: true }).catch(() => []);
  for (const worktree of worktrees) {
    if (!worktree.isDirectory()) continue;
    await sanitizeSettingsFile(
      path.join(dir, "worktrees", worktree.name, "config.worktree"),
      `${label}/worktrees/${worktree.name}/config.worktree`,
      removed,
    );
  }
}

/**
 * Walks a restored tree (never following symbolic links) and, in every Git
 * directory at any depth, removes `hooks/` and every setting outside the
 * ordinary allowlist. A Git directory is a folder named `.git` or a folder
 * that Git would open as one (HEAD plus objects/ and refs/, or HEAD plus
 * `commondir`), which also covers `.git/modules/*` and `.git/worktrees/*`.
 * Every `commondir` file is removed. A `.git` symbolic link is removed because
 * its target cannot be checked. Returns what was removed, as paths relative
 * to `rootDir`.
 */
export async function stripRestoredGitHooksAndSettings(rootDir: string): Promise<string[]> {
  const removed: string[] = [];
  const visit = async (dir: string, label: string): Promise<void> => {
    if (await isGitDirShaped(dir)) await sanitizeGitDir(dir, label || ".", removed);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const child = path.join(dir, entry.name);
      const childLabel = label ? `${label}/${entry.name}` : entry.name;
      if (entry.name === ".git" && entry.isSymbolicLink()) {
        await fs.rm(child, { force: true });
        removed.push(`${childLabel} (symbolic link)`);
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (entry.name === ".git" && !(await isGitDirShaped(child))) {
        await sanitizeGitDir(child, childLabel, removed);
      }
      await visit(child, childLabel);
    }
  };
  await visit(rootDir, "");
  return removed;
}

export function formatStrippedGitSettingsLog(removed: readonly string[], limit = 100): string {
  const shown = removed.slice(0, limit).join("; ");
  const more = removed.length > limit ? `; and ${removed.length - limit} more` : "";
  return `[gsam] Restore left out Git hooks and settings that came back from the remote target: ${shown}${more}\n`;
}
