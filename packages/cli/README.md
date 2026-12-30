# @vigiejs/cli

The commands of [Vigie](https://github.com/ChronicStone/vigie) for an app and its CI. They run on Node 20, Bun and Deno, and npm installs nothing else.

```bash
npx @vigiejs/cli init      # connects the apps of this folder
npx @vigiejs/cli check --against # reads your definitions, and tries them on what your app sent
npx @vigiejs/cli deploy    # in your CI: the release, the source maps, the definitions
```

A Vigie that is away does not stop a release: `deploy` says so, ends with 0 and keeps what it had to say in `vigie-receipt.json`.

`npx @vigiejs/cli --seed` starts a Vigie on this machine, with a day of an invented shop. Its server is in this package and runs on Bun, which is fetched once when you have none.

Use `deploy --strict` to exit with 3 when Vigie is unreachable. A refusal always exits with 4. Send a saved receipt with `vigie deploy --receipt vigie-receipt.json`.

Run `vigie update --check` in your app to preview package changes. Use [deploy/update.sh](https://vigie.chronicstone.dev/docs/self-host/update) on the server.

[Every command](https://vigie.chronicstone.dev/docs/reference/cli)
