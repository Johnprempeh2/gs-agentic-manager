/**
 * The Tasks list or board URL (/issues, with or without a company prefix), and
 * nothing below it. Shared by the build, which preloads the Tasks page on these
 * URLs the way it preloads the task page on task URLs (GRE-8192).
 */
export const ISSUES_LIST_PATH = /^(?:\/[^/]+)?\/issues\/?$/;
