// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import { spawnSync } from "node:child_process";

type Env = Record<string, string | undefined>;
/** What a CI run says about itself: which CI, a link to the run, the commit, the branch and who started it. */
export type FromCi = { /** The first line of the commit, which is the name people give a release. */ title?: string; source: string; url?: string; commit?: string; branch?: string; author?: string };

/** Null outside a CI Vigie knows. A variable that is set to nothing counts as not set. */
export function fromCi(env: Env): FromCi | null {
  const found = read(env);
  return found && (Object.fromEntries(Object.entries(found).filter(([, value]) => value?.trim())) as FromCi);
}

/** A CI builds the commit that is checked out. Without git, a release is known by its version alone. */
export function titleOfCommit(folder = process.cwd()) {
  const { stdout } = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return stdout?.trim().slice(0, 200) || undefined;
}

function read(env: Env): FromCi | null {
  if (env.GITHUB_ACTIONS) {
    const { GITHUB_SERVER_URL: server = "https://github.com", GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = env;
    // On a pull request, the commit GitHub names is a merge that nobody pushed.
    return { source: "GitHub Actions", url: repo && run ? `${server}/${repo}/actions/runs/${run}` : undefined, commit: env.GITHUB_SHA, branch: env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME, author: env.GITHUB_ACTOR };
  }
  if (env.GITLAB_CI) return { source: "GitLab", url: env.CI_PIPELINE_URL ?? env.CI_JOB_URL, commit: env.CI_COMMIT_SHA, branch: env.CI_COMMIT_REF_NAME, author: env.GITLAB_USER_LOGIN };
  if (env.CIRCLECI) return { source: "CircleCI", url: env.CIRCLE_BUILD_URL, commit: env.CIRCLE_SHA1, branch: env.CIRCLE_TAG || env.CIRCLE_BRANCH, author: env.CIRCLE_USERNAME };
  if (env.BUILDKITE) return { source: "Buildkite", url: env.BUILDKITE_BUILD_URL, commit: env.BUILDKITE_COMMIT, branch: env.BUILDKITE_BRANCH, author: env.BUILDKITE_BUILD_CREATOR };
  if (env.VERCEL) return { source: "Vercel", url: env.VERCEL_URL && `https://${env.VERCEL_URL}`, commit: env.VERCEL_GIT_COMMIT_SHA, branch: env.VERCEL_GIT_COMMIT_REF, author: env.VERCEL_GIT_COMMIT_AUTHOR_LOGIN };
  return null;
}
