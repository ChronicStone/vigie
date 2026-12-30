/** A loader of the app's own, on Bun. */
Bun.plugin({ name: "words", setup: (build) => void build.onLoad({ filter: /\.words$/ }, async ({ path }) => ({ contents: `export const word = ${JSON.stringify((await Bun.file(path).text()).trim())};`, loader: "js" })) });
