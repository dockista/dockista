# Releasing

For the maintainer. All seven packages share one version. The first version is published by hand,
because npm can only trust a workflow for a package that already exists. After that, pushing a
tag is enough.

Checked against the npm and GitHub docs in December 2026. Run the commands in Bash (Git Bash on
Windows), in the root of the repository.

## First release

### 1. GitHub

1. [Create the organization](https://docs.github.com/en/organizations/collaborating-with-groups-in-organizations/creating-a-new-organization-from-scratch)
   `dockista` and in it the **public** repository `dockista`. Name and visibility matter: npm
   compares the repository with `repository.url` in each `package.json`, and provenance only works
   for public repositories.
2. Make the first commit. The email address in it becomes public, so first set your
   [GitHub noreply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
   for this repository. Then stage everything, so that the commit has the current files and not an
   older staged state:

   ```bash
   git config user.email "<id>+<login>@users.noreply.github.com"
   git add -A
   git status --short                # only lines starting with "A  "
   git commit -m "Initial release"
   git log --format='%ae %ce'        # must show the noreply address twice
   ```

   To correct the address before you push, set it again and run
   `git commit --amend --reset-author --no-edit`.
3. Push `main` and wait until the **Tests** workflow is green.
4. In the repository settings, turn on
   [private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).
   `SECURITY.md` points to it.
5. [Create the environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
   `npm` under **Settings > Environments**:
   - Add yourself as a required reviewer. Every release then waits for your approval. Leave
     **Prevent self-review** off if you are the only maintainer.
   - Under **Deployment branches and tags**, choose **Selected branches and tags** and add a tag
     rule for `v*`.
6. Optional: add a [ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository)
   for tags matching `v*`, so that nobody else can create, move or delete them.

### 2. npm

1. [Create an npm account](https://docs.npmjs.com/creating-a-new-npm-user-account) and
   [turn on two-factor authentication](https://docs.npmjs.com/configuring-two-factor-authentication).
   npm asks for it on every publish.
2. [Create the npm organization](https://docs.npmjs.com/creating-an-organization) `dockista` with the
   free plan for public packages. Its name is the scope, so `@dockista/*` belongs to you from then
   on. If the name is taken, stop here: every package name would have to change.

### 3. Publish 0.1.0 by hand

Set the release date in `CHANGELOG.md`, commit and push. Then start from a clean checkout of
`main`:

```bash
git status --short   # must print nothing
pnpm install --frozen-lockfile
pnpm turbo build typecheck test lint
pnpm test:browser    # needs Chrome
rm -rf tarballs
pnpm --filter './packages/*' exec pnpm pack --pack-destination "$PWD/tarballs"
ls tarballs          # seven files ending in -0.1.0.tgz
```

`pnpm pack` replaces the `workspace:^` ranges with real versions. Do not run `npm publish` inside a
package folder, npm would publish the ranges as they are.

Log in and publish in this order, dependencies first:

```bash
npm login
npm whoami

for name in core theme dom popout react vue angular; do
  npm publish "./tarballs/dockista-$name-0.1.0.tgz" --access public || break
done
```

npm asks for your second factor. The page it opens offers to skip further prompts for five
minutes. If the loop stops, run it again with only the names that are still missing; npm refuses
to publish the same version twice.

Try the result in an empty project, for example with the quick start from the root README.

### 4. Tag it

```bash
git tag v0.1.0
git push origin v0.1.0
```

This starts the **Release** workflow. It builds, waits for your approval, sees that all seven
versions are already on npm and skips them. So it is also a safe first test of the workflow.
Afterwards, create a GitHub release from the tag with the text from the changelog.

Version 0.1.0 has no provenance, because it was not published from GitHub Actions. All later
versions have it.

## Before the second release: trusted publishing

[Trusted publishing](https://docs.npmjs.com/trusted-publishers) lets the workflow publish without a
stored token.

**Do this only when the next release is ready.** A new configuration expires if nothing is published
with it within two days.

You need npm 11.15 or newer (`npm --version`) and must be logged in. See
[`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust).

```bash
for name in core theme dom popout react vue angular; do
  npm trust github "@dockista/$name" --file release.yml --repo dockista/dockista --env npm --allow-publish --yes
  sleep 2
done
```

The same can be set on npmjs.com for each package, under **Settings > Trusted publishing**: GitHub
Actions, organization `dockista`, repository `dockista`, workflow `release.yml`, environment `npm`.
Allow `npm publish` there, by default only `npm stage publish` is allowed.

npm does not check these values when you save them. A mistake shows up as `ENEEDAUTH` during the
release. An existing configuration cannot be edited: show it with `npm trust list @dockista/core`,
remove it with `npm trust revoke --id <id> @dockista/core` and create it again.

After the first release that worked this way, open **Settings > Publishing access** for each package
and choose **Require two-factor authentication and disallow tokens**. The workflow is not affected.

## Every later release

1. Set the new version in all packages:

   ```bash
   pnpm --filter './packages/*' exec npm pkg set version=0.1.1
   ```

2. Add the version and date to `CHANGELOG.md`.
3. Commit, push to `main` and wait until **Tests** is green.
4. Tag that commit:

   ```bash
   git tag v0.1.1
   git push origin v0.1.1
   ```

5. Approve the `publish` job on the **Actions** page.
6. Check one package with `npm view @dockista/core`, then create the GitHub release.

The workflow stops before building if the tag and a package version differ. A version with a hyphen,
such as `0.2.0-beta.1`, gets the npm tag `next` instead of `latest`.

## If something goes wrong

- **The release stopped halfway:** choose
  [**Re-run failed jobs**](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs).
  Packages that are already on npm are skipped, the others are published from the same tarballs.
- **The tag was wrong and nothing is published yet:** delete the tag, fix the version and tag again.
- **A published version is broken:** publish a fixed version and
  [deprecate](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions) the
  broken one. A version number can never be used again, not even after
  [unpublishing](https://docs.npmjs.com/policies/unpublish).
