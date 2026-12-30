import { join } from 'node:path'

/** The server of Adonis asks for this one while it runs, and a file that stands alone has nowhere to find it. */
const mimeTypes: Bun.BunPlugin = {
  name: 'mime-types',
  setup: (build) =>
    void build.onLoad({ filter: /http-server\/build\/define_config-.*\.js$/ }, async ({ path }) => ({
      contents: `import * as mimes from 'mime-types'\n${(await Bun.file(path).text()).replaceAll(/\S*\(.*?\)\("mime-types"\)/g, 'mimes')}`,
      loader: 'js',
    })),
}
/** What Adonis loads only for those who use it, and that is not installed here. */
const external = ['@aws-sdk/*', 'edge.js', 'mjml', 'youch', 'pino-pretty', '@adonisjs/assembler', '@japa/*']

export async function inOneFile(app: string, folder: string, how: Partial<Bun.BuildConfig> = { compile: { outfile: join(folder, 'app') } } as never) {
  const { success, logs, outputs } = await Bun.build({ entrypoints: [app], external, plugins: [mimeTypes], outdir: folder, throw: false, ...how } as Bun.BuildConfig)
  if (!success) throw new Error(logs.join('\n'))
  return outputs[0]!.path
}
