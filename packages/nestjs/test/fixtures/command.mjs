/** A command of nest-commander, that prints its result and writes a line. Run by lines.test.ts. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { VigieModule } from '@vigiejs/nestjs'
import { Command, CommandFactory, CommandRunner } from 'nest-commander'
import pino from 'pino'

class Export extends CommandRunner {
  async run() {
    console.log('email;order\nann@shop.example;7')
    process.stdout.write('bob@shop.example;8\n')
    pino().info({ order: 7 }, 'exported')
  }
}
Command({ name: 'export', options: { isDefault: true } })(Export)
class AppModule {}
Module({ imports: [VigieModule.forRoot(process.env.ALL ? { follow: { console: true } } : {})], providers: [Export] })(AppModule)
await CommandFactory.run(AppModule)
