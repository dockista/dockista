# Releasing

For the maintainer. All seven packages share one version, and pushing a tag publishes it. Run the commands in
Bash (Git Bash on Windows), in the root of the repository.

Version 0.1.0 was published by hand, because npm can only trust a workflow for a package that exists. A new
package needs the same once: build, `pnpm pack`, then `npm publish <file>.tgz --access public`. Never run
`npm publish` in a package folder: npm would publish the `workspace:^` ranges as they are.

Checked against the npm and GitHub docs in December 2026.

## Before the second release: trusted publishing

[Trusted publishing](https://docs.npmjs.com/trusted-publishers) lets the workflow publish without a
stored token. Set it up together with the environment `npm` under **Settings > Environments** on GitHub: add
yourself as a required reviewer, and a tag rule for `v*`. Every release then waits for your approval.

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
