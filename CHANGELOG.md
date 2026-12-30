# Changes

## 2.4.2

**The SDK**

- **A live connection takes the time it needed to open.** A page that listens to `text/event-stream` was measured until Vigie stopped waiting for it, some 25 seconds, and that made a live screen look like a slow route in alerts and charts. In AdonisJS and NestJS. Leaving such a page is no longer an abandoned request.
- **One span too long to wait keeps none of the others out** while Vigie is away.

**The server**

- **The bar of today is drawn when you count different things**, such as customers. It was left out until the day was over.

## 2.4.1

**The SDK**

- **A request is no longer kept in memory after its answer.** Each one stayed until the next full collection of Node.js, with all that it led to. An app under load holds less, and spends less time in its collections. Nothing that was sent is left out.
- **What waits to leave is kept as text**, which is a sixth of what it took.
- **A query costs less to follow.** The names of its metrics and of its attributes were made again each time.
- **The id of the machine is on all the traces of an app**, from the first one. Those of the first moments had none.

## 2.4.0

### Before you update

**The server**

- **It is fetched, no longer built.** Each release has an image for amd64 and arm64, `ghcr.io/chronicstone/vigie`. A server that you have already takes the new command once: `docker run --rm ghcr.io/chronicstone/vigie:2 cat /app/deploy/update.sh > deploy/update.sh && sh deploy/update.sh`. `deploy/install.sh --build` still builds from source.
- **A step of a flow is done only by a run that is over and did what it had to.** One that failed, waits, is put off or is unknown does no step. Your flows are read this way as soon as the server is updated, and `vigie check --against` says how many of the last 7 days stand elsewhere.
- **An alert has one limit.** `above` with `below`, or `keep` with either, is refused. One of the two was dropped without a word.

**The SDK**

- **An AdonisJS or NestJS app that imports evlog does three things.** `@vigiejs/adonis` and `@vigiejs/nestjs` brought it until now, and set it up. An app that only calls `useLogger()` or `ctx.log` changes nothing.
  1. Add evlog to the `package.json` of your app.
  2. Call its `initLogger` yourself, with your own drain and masks.
  3. Write with the logger of evlog itself: `EvlogModule` of `evlog/nestjs` in NestJS, and in AdonisJS one short file that the docs have. Vigie hears it, and is given nothing.
- **`--import @vigiejs/sdk/register` follows requests by itself.** Until now it did so only beside `@opentelemetry/auto-instrumentations-node`, and said so when that was missing. `VIGIE_TRACES_OFF=1` keeps it to what your app says. An app that already has an OpenTelemetry or a Sentry of its own keeps it, as before.
- **What your app prints is now in Logs**, `console` included. An app that prints a lot sends more than before: `follow: { console: false }` keeps the lines of its loggers alone.
- **`traceparent` goes to your own hosts alone.** If a service of yours is on the internet, name it in `own`, or its trace stops there. Of the address of another company, only the host is kept, and the operation that you named in `providers`. An AdonisJS app with a `config/otel.ts` that sends its traces to somebody else too keeps both as they were.
- **`trace_id` and `span_id` are no longer written into what pino, winston and bunyan print.** Search Vigie by the trace instead.
- **A second `vigie.test()` that overlaps the first is refused.** It took its events.
- **In NestJS, a run is called `task <name>` in its trace**, as in AdonisJS.

**The CLI**

- **A Vigie that is away no longer fails your release.** `vigie deploy`, `mark` and `sourcemaps` ended with 1. They warn, end with 0 and keep what they had to say in `vigie-receipt.json`, which `vigie deploy --receipt` sends later. `--strict` ends with 3.
- **An app with `vigie.ts` and a folder `vigie/` has both read.** The folder won and the file was dropped without a word, so an app that ran `vigie export` lost what `vigie init` had written. The next `vigie check` shows what comes back.
- **Every command has the same exit codes.** 0 done, 1 what you wrote is wrong, 2 the command is wrong, 3 no answer, 4 refused. `vigie mark -- <command>` always ends with the code of its command.
- **`vigie sourcemaps --delete-maps` fails when a map is still in the folder**, of a style sheet too, and names it.

### Works until 3.0

`vigie check` says where your app still has these, and `vigie upgrade` rewrites the last two.

- **The logger that Vigie gave**: `useLogger()`, `ctx.log`, `getActiveLogger()`, `runWithEvent()` and the `log` of `runJob`. Write with the logger of your app, or put a field on a request with `set` of a `vigie.context`. `vigie.run` takes the place of `runWithEvent`.
- **`vigie.alert`, `vigie.flow`, `vigie.event` and the others that describe.** They are `defineAlert`, `defineFlow`, `defineEvent`, with the same options.
- **`namespace Vigie`**, for the types of your app. They go in the module now: `declare module "@vigiejs/sdk"`.

### New

**The server**

- **A request or a run whose line the app did not keep is still counted.** Its record has `vigie.counted: true`. Routes, Jobs, Issues, flows, alerts and customers have it, Logs does not, and its page opens and says that its line was not kept.
- **One command updates it.** `deploy/update.sh` tries the new version on a copy, makes a backup and switches. If the new one does not answer, the version before comes back by itself. `back` goes back, `--check` only says what is out, and `auto on` takes the patches every night. Settings, Server has the command, and the newer version once it was found.
- **An alert can watch more**: any metric that you send, what waits in a queue, and what becomes stuck in a flow. `on: metric("process.memory.usage"), max: "value", above: "410MiB"`, `on: job("parcels.ship"), waiting: "oldest", above: "15m"`, `where: { transition: "stuck" }`. `for` waits before it speaks, and `quiet` keeps it silent at night.
- **A step of a flow can be done by several things, and a flow can end early.** `on: [cardPaid, transferPaid]`, and `ends: [{ on: refused, as: "Refused" }]` beside the steps.
- **What ended can begin again.** An order that is refused, corrected and placed once more counts once, by its last round, and its page says "Began again". A period with more than 2,000,000 steps is read without it, and the flow says that restarts are not counted.
- **A job can run once a month**, `defineJob("bills.send", { at: "08:00", monthDay: 5 })`. The 31st is the last day of a shorter month.
- **An id can be of one kind only when a field beside it says so**: `ids: [{ in: "subject.id", when: { "subject.type": "order" } }]`.

**The app**

- **A run that was refused says Refused**, with its reason, and is counted apart from those that failed. No alert on failures counts it.
- **A log is drawn by its shape.** A list of things alike is a table, `changes: { price: [10, 12] }` shows what it was and what it is, `why`, `fix` and `link` are on top, and AI calls, queries and audits have their units. "Copy as code" on a group gives the `defineLogRenderer` that says the rest.
- **An agent reads a log as a person does**: its title, its columns and their units, in `find` and in `open`.
- **A customer goes by its name** in the lists of dashboards and of Explore, and by an alias for who may not see it. Two of one name each say their id.
- **Provider calls are counted by who was called and what was asked**: `provider`, `operation` and `method` are fields of `"calls"`. Jobs have `code`, why one waits or was refused.
- **The page of a log says each fact once.** With a renderer of yours its head is your title and your columns, and no more. An error says why it happened, what to do and where it broke under its title. Of its fields, the group that the log is about is open, and each of the others is one line that says what matters: `Request  POST /v1/orders/7816/pay  402  76 ms`. What you open stays open from a log to the next.
- **A list of things that each have a time is drawn as steps**, one under the other, with the first five and the last five when there are more than twelve. Another list stays a table.

**The SDK**

- **`define…` describes, `vigie.…` does.** `defineAlert`, `defineFlow`, `defineEvent`, `defineJob`, `defineRoute`, `defineError`, `defineEntity`, `defineAction`, `defineScreen` and `defineProject` are functions of `@vigiejs/sdk`.
- **`defineLogRenderer` says how a log is read**, whatever logger wrote it: `defineLogRenderer("payment", { title: ({ payment }) => `${payment.provider} ${payment.status}` })` is for every log that carries `payment`. With `columns`, `fields` and `show`, as an event has.
- **Its names, its values and its units are those of your logs.** Write their type in `interface LogFields`, or for one renderer, `defineLogRenderer<RefundLog>("refund", …)`. `vigie types` writes `vigie-logs.d.ts` from the last 7 days: names and kinds, and never a value. Your type wins over it. As soon as either is there, a name that your logs do not have is red. `vigie check` says when the file is old, or when nothing is known.
- **`fields` says how each value is read, in the shape of the log**: `fields: { payment: { amount: money("EUR"), status: { bad: ["declined"] }, attempts: { bad: { above: 2 } } } }`. What is bad is red wherever it is shown. On an event, a job or a route, it is `field(text(), { bad: ["failed"] })`.
- **Your types go in the module, and no longer in a global.** `declare module "@vigiejs/sdk" { interface LogFields extends AppLog {} }`, or `"@vigiejs/adonis"`, `"@vigiejs/nestjs"`, which give all that the SDK gives.
- **OpenTelemetry comes inside `@vigiejs/sdk`**, one file for each library that your app has, and an app installs none of it. It takes 2 to 3 MB on disk instead of 49 to 50, 45 to 75% less processor to start (NestJS: 20% more), and 11 to 33 MB more memory at rest instead of 22 to 55.
  - **At 1,000 requests a second it is not lighter yet.** An app then holds 112 MB more than without Vigie with Hono on Node.js (113 in 2.3.1), 42 on Bun (38), 185 with NestJS (140) and 181 with AdonisJS (160). Only 6 to 17 MB of it are in use, less than in 2.3.1; Node.js collects the rest late. A request takes 27 to 53 µs more processor than in 2.3.1, for the lines of the app now leave too. In an AdonisJS app the slowest answer of a hundred came after 14 ms at that pace, and after 8 in 2.3.1.
  - `vigie upgrade` takes out what no longer serves: `@opentelemetry/auto-instrumentations-node`, `@adonisjs/otel` and its `config/otel.ts`. An app that keeps them goes on as it is. `vigie check` says it in one line.
  - Requests are sent by Vigie itself, to `VIGIE_URL` with `VIGIE_KEY`. `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_COMPRESSION` and `OTEL_EXPORTER_OTLP_CERTIFICATE` say nothing of them any more. The variables of OpenTelemetry about sampling, limits, resources and propagation are read as before.
  - An app that is one compiled file has its requests, its queries and its calls, also without a framework.
- **The logger is yours.** Vigie provides none, and records each request and each job without one. pino, winston, bunyan, evlog, the loggers of AdonisJS and NestJS, `console` and what the app prints itself are heard on Node.js, on Bun and in one compiled file, and none has to be named.
  - A line is in Logs under its request or its job, with its level, its fields and its error. The line that a logger writes at the end of each request is left out, for the request says it.
  - What evlog says of a request is on that request, so a customer or an order that you `set` there is found in Customers, Flows and the filters. The `operation` that it sets is the name of the request, the job or the command. An error that you note there, on a request that is answered all the same, is on it too.
  - What your app takes out of its lines never leaves it. Vigie takes out what is left of passwords, tokens, keys, cookies, cards and e-mails, in the fields, in the words and in a `console.table`.
  - What the exception handler of an AdonisJS app adds to its line, with `context()`, is on the request.
  - 10,000 lines a second arrive. Above that, or while Vigie is away, a line says how many were left out.
  - `follow: { logs: false }` turns it off.
- **`vigie.drain` takes the lines of a logger that prints nothing**, as its drain, its sink or its transport: `sinks: { vigie: vigie.drain }`.
- **What an app said just before it broke down arrives**, after an error that nobody caught or a `process.exit`. An app that ends never waits more than two seconds for a Vigie that is away.
- **`vigie.run` records work that nothing follows, and `vigie.call` a call that nothing follows**, such as SMTP. `run.skip`, `run.retry` and `run.deny` say how it ended. `runJob` and `@VigieJob` stay.
- **You can say that an answer is expected.** `expected: [404]`, on an operation of `providers` or in `vigie.call`. The call keeps its status, and is no failure.
- **BullMQ without NestJS takes one step**: `observe(new Worker("labels", print, { connection }))`, with `const { observe } = vigieBullMQ()` of `@vigiejs/sdk/bullmq`, and the same around a `Queue`.
- **More is followed**: the functions and steps of Inngest, the tasks of Nitro, Workers of Cloudflare with `vigie.worker`, and in AdonisJS its e-mails and commands. An e-mail goes by the function that writes it, by its view, or by the name you give it. An adapter of your own is written with `@vigiejs/sdk/adapter`.
- **Pages and a CI can send through your app**, for a Vigie that they cannot reach: `relay` and `relayReleases` of `@vigiejs/sdk/relay`, or `relay` in the config of AdonisJS. A page sends 128 kB at once at the most.
- **Every start takes the same options**: `follow`, `providers`, `own`, `secrets`, `ignore`. The old names still work. AdonisJS has one config, `config/vigie.ts`; an app that has a `config/otel.ts` keeps it.
- **An AdonisJS app with a sign-in of its own says who asks**, with `user` in `config/vigie.ts`.
- **`vigie.test()` has `.runs`, `.calls`, `.requests` and `.lines`.** `lines` is what is sent and is none of the others. It needs no address.
- **Page apps that share a browser key keep their own names**, once the key has a list: `vigie token --kind browser --services storefront,back-office`. A page can be built before its key is known, with `key: 'later'`, then `vigie pages dist --key vb_…` for each place.
- **`data-vigie="Pay"` names a button, and `texts: false` keeps the words of all others out.** `vigie init` writes it for a new app.
- **What Vigie cannot do is said once on the console**, in the app and in the page: a queue that can't be read, a sending that is refused, an outcome that it does not count.

**The CLI**

- **`@vigiejs/cli` installs no other package**, and runs on Node.js 20, Bun and Deno. It is 20 MB, and was 107 with 63 packages.
- **`vigie check` reads your definitions of logs over what was really sent**: how many it fits, with an example, and the newest one whose title falls away, with what it does not have. `vigie apply --watch` shows each save on the log that is open.
- **A React component of yours is drawn in an app that has no React**: the CLI brings it. An app that has React and react-dom draws with its own.
- **A definition that reads something and does not show it is refused**, with its line, by `vigie check` and `vigie apply`.
- **`vigie update` brings all the `@vigiejs/*` packages of an app to one version**, no further than your server, and puts your files back when the install or the check of your definitions fails. `vigie update back` undoes it.
- **`vigie upgrade` writes the `defineLogRenderer` of version 1 as one of today**, with its title, columns, units and bad values. What the old one worked out by itself is named above it.
- **Every command has `--json`.** `vigie doctor` says when Vigie last heard each app, `vigie token` makes a key from your own machine, and `vigie check` and `apply` say what an older Vigie does not know, and when `below: "usual"` can never fire.

### Repaired

**The server**

- **Bars that count how many different ones there were are right.** The customers of a day were too few: it was the average of smaller steps.
- **The memory, the processor and the pauses of a process arrive.** They were measured and never sent.
- **`vigie backup` copies the `vigie.db` that `VIGIE_STATE_DB` names**, and fails when a database is missing. It left it out and said nothing.
- **A click always leads to its request.** One trace in 1,250 has an id that holds the digits of a card. It was masked as one, and led nowhere.
- **A live connection that is closed early is not among the slowest traces.**
- **A release sent to the port of the apps is told where it goes.** It heard only "Not found".

**The app**

- **The time of a log is the time of its own request.** What called that request was one of its steps, so a payment of 76 ms had a step of 143.
- **What nobody said is not invented.** A run says "Try 2", and no longer "2 of 5" when its queue never said 5. One that came without a duration shows "–", and is in no average. It was 0 ms.
- **The answers of a provider are red only for the part that failed**, and two addresses with one name each show their own.
- **The menu of a figure on a dashboard opens under the mouse**, a few words are no longer cut, and a column with nothing in it is gone.

**The SDK**

- **A request is open until its answer has left, or its caller has.** Its time is that of the whole answer: a stream on `Bun.serve` or in TanStack Start had the time of its first byte.
- **An answer of 500 is a failure even when nothing was thrown.**
- **One failure is one issue**: an error printed on `stdout` and on `stderr`, a delivery that failed and its run, an exception that is told by its class here and by its code there. A run of the outbox has the class, the stack and the code of its error.
- **The console never shows the words of an error that Vigie did not make.** A query of the outbox that failed was printed with its values.
- **A long text never stops your app.** What takes secrets and e-mails out of an event reads each text once. A line of 99 KB could hold an app for 3 seconds.
- **Without a `url`, no queue and no database is read.** An app with an outbox was asked every minute how it stands.
- **A Next.js app that is told to stop loses nothing of its last two seconds.** It ends in the same millisecond, and what its requests and its logger had just said was lost.
- **An app that is told twice to stop hears it twice**, and no longer a third time.
- **In an app that has Sentry too, what Vigie sends is no call of the app.**
- **A Redis command has the pattern of its key**, `session:*`, and never whose it is. What looks like an e-mail in an address is masked.
- **`VIGIE_SERVICE`, `VIGIE_ENVIRONMENT` and `VIGIE_RELEASE` are read the same way everywhere.**
- **On Bun, the memory of a process is read without a stop.** Each reading walked over every living object: with a million of them the app answered nobody for 0.05 to 0.4 seconds, twice a minute.
- **On Bun, `ignore.paths` leaves out the whole request**, with its queries and its lines.
- **A compiled AdonisJS app has its traces.** It has to include `mime-types`.
- **The wait of a second try is its own**, or is not said. In NestJS it was counted from when the job was first asked for.
- **The queue adapters record what a queue keeps to itself**: a heartbeat that failed, the end of an outage, and why a run could not be settled.

## 2.3.1

What a week of real traffic showed, and a shop made for a demo did not.

- **A route shows the time of its own call.** When a page asks twenty things at once, all of them share one trace, and the clock of a browser may be half a second away from yours. Routes and issues drew the whole page, with parts of 0 ms. They draw the one call now. An app that counts its queries, as those with `@vigiejs/adonis` do, has the queries and the database time of each route alone; for the others, both are still those of the whole trace. So is what a route waited for from a provider.
- **A queue that a provider refuses says how many are put off, and since when.** "0 waiting" was true and helped nobody: what was refused comes back tomorrow. The map, Home, Jobs, an incident and the page of the provider say the same.
- **The map opens on all of it when that can be read**, and else on the block in trouble, without a void beside it.
- **A connection kept open for more than 30 seconds, as live updates are, is not among the slowest traces.** Search still finds it.
- **Releases have their short name in their header**, and the names over a chart no longer cross. A worker's name is whole.
- **A provider that nobody asks at the moment no longer says "0 of 0 a minute".**
- **A run with eight tries has eight that can be read**, side by side, and no empty block beside them.
- **An incident names the errors behind it** when they came without a message, and a stack shows the file of each frame, whatever its folder.

## 2.3.0

- **Every page is drawn again, in one look.** Blocks on a dark ground or a light one, one blue, and red only for what is wrong. A name, a path, a release and a query keep the same ink on every page, and what a header holds stands at the same place everywhere.
- **The menu says where things are.** Search is at its top, the places are in groups (Triage, Investigate, System, Product, and those of your own project), and a place opens on its own pages under it. Settings are one page with a menu of its own.
- **Logs are a list, one line for each entry, in the order of time.** A line opens at the right with what it says, its trace, its error and its fields. Any value there filters the list. In **Live**, a line that has just come has a light on it for a moment.
- **One kind of event is a filter of its lines**, no longer a page of its own. Its median, its slowest 5%, its columns and its groups are there. An address that you kept still leads to it.
- **The map is a canvas.** Walk around it, zoom, look for a place, and open one beside it. A service, its queue and its workers stand in one street, with what they all share under them, and one wire goes from one block to another. A system of 200 services stays readable.
- **Home begins with what needs somebody.** What an agent waits for is allowed or refused there.
- **Issues open on the Inbox**, those that nobody took. **Traces open on the slowest**, and **Web** on its views.
- **An issue says where it broke in time.** The steps before the error, the lines of your code, what the failures share, and the releases, on one page.
- **Settings are blocks with real figures.** What each channel sent day by day, how full the disk is and by what, how much of its life a key has spent, what each role may do, beside each other.
- **What does not exist says so.** An issue, a run or an order that is gone has one sentence and the way back. It said that it did not load.
- **What waits has the room of what comes.** A page no longer jumps while its answers arrive.
- **What did not load says so once, with why and Try again.** The rest of the page stays.
- **Beside Ask Vigie, a page has the layout of the room it has left.** Its columns were cut.
- **A phone has every page.** Lists are cards of two lines, and what opens beside comes from the bottom.
- **A layout written in code can place more.** `automations`, `releases`, `web` and `statusPage` in the menu, `same` on a run and `errors` on an issue.
- **A search reads a value that ends with a backslash.** `path:"C:\files\" status:500` was one filter, and is two.

## 2.2.1

- **A run that is put off for longer than a week says the same everywhere.** Its page said "215 times, 54 days", and the lists "28, 7 days": they read the last week alone.
- **A flow of more than three steps has the width of the page.** Beside another one, the names of its steps were cut.
- **A query that begins with `with` is named by what it does.** One was "AND cart_line" in the steps of a request, and is now "select from cart_line".
- **A script that Redis runs is `evalsha`**, without the 40 characters of its hash.
- **A queue that others went past says how many of its runs are blocked.** It said that they run.
- **The names of the containers that stand beside Docker Swarm are short**, as "proxy" for "proxy-" and 25 characters. Copy `deploy/server/collector.yml` again to have it.

## 2.2.0

- **Elysia is followed, on Bun and on Node, from 1.2 on.** Each request has its route, what it asked of the database and what it called. A failure says its error, where Elysia answered 500 without a word. Your app answers as it did. An answer that is always the same, as `.get("/", "ok")`, is given by Bun itself and is not counted.
- **A full-stack app shows its queries.** Nuxt, Next.js, SvelteKit, TanStack Start and SolidStart start with one module more, `node --import @vigiejs/sdk/register`, and one trace goes from the click to the page, to its API and to the SQL. `vigie init` sets it when the app has a database driver. TanStack Start and SolidStart pack that driver into one file, where nothing could follow it: with the SDK in the app, it now stays beside it.
- **The requests of a full-stack app keep their name beside the SDK.** With both, a request of Nuxt was `GET` alone, without its route and without its error.
- **Next.js and SvelteKit are seen with `@opentelemetry/api` 1.10.** That version takes no part in one that says it is older. With it in the app, `@vigiejs/web` saw no request of the server.
- **Queries and pages of SvelteKit are one trace.** Beside an OpenTelemetry, a page was a second request in a trace of its own, without its route and its loaders.
- **`vigie init` changes the program that is your app.** Of `node migrate.js && node server.js` it took the first one, and `node build` it left to you.
- **The API routes of SolidStart have a name.**
- **In Hono, an error in an app inside another is said once.** It was on the request twice.
- **`customer.set` is for one request, whatever the framework.** With Express, Fastify, Hono and Elysia it was for the whole process: an event of another request could carry the wrong customer. It is now on that request, and on its events that have `...customer.fields`. A server that was started inside a `run` no longer shares one customer between its requests either. A job has what the `run` around it said, and what it learns is not on the next one.
- **On a server, a `set` outside of any request, job or trace of yours is left out**, and the console says so. Around a message of a WebSocket or a script, use `customer.run({ … }, work)`. What is true of the whole process, such as its engine, is a function that you give when it starts: `engine.set(() => ({ engine: "v2" }))`. Given inside a request, it is for that request.
- **SvelteKit says what went wrong.** With `@vigiejs/web` alone, an error of version 3 read "[object Object]".
- **A full-stack app is one service.** `@vigiejs/sdk/register` reads `VIGIE_SERVICE`, `VIGIE_ENVIRONMENT` and `VIGIE_RELEASE` first, as `@vigiejs/web` does.
- **The environment is the first word of the bar**, before the name of the page: `Prod / Logs`. It was a line under the name of the project, in a menu as wide as the side of the page. Its square is full where a mistake is felt, half full for the next one, empty for the rest. The name of the project leads home, or to your other projects, and **Connect an app** is in the menu under your name.
- **A key is made for an environment that exists.** `vigie token --env production` made one for "production", where Vigie says `PRD`: what was sent with it was on no page. It now takes the name that an app sends, the one on the page or the key, and refuses any other.

## 2.1.0

- **Vigie shows your server.** CPU, memory, load, disks and network of each machine, and what each container uses, are in a dashboard named **Server**. It is there as soon as they arrive: [two files and one command](https://vigie.chronicstone.dev/docs/install/server) start the standard OpenTelemetry Collector, with Docker and Swarm or without.
- **Incidents has one line for each alert.** One that fires every hour was two hundred lines of the same words. It is now one: on which days it fired, how many times and for how long in all. Beside it are the hours at which it fires, for thirty days, and each time with what was done.
- **An alert says what it watches under its name**, and says it once.
- **Explore opens on how much each route is used.** It opened on the slowest requests of each route, which is a few points where there is little traffic. And each line has a figure for the whole period.
- **Machines that a release put away stand behind their number**, "6 stopped", under those that run.
- **A visit across midnight is counted to its end.** When its second half arrived hours late, a flow of visits said that it stopped at the last page before midnight.
- **A run that was too early says so.** One that asks for something that is not there yet, and comes back every six hours, was two hundred tries that were all named "Try 1". It now says how many times it was put off, since when, how often it looks and what it waits for, and each time is a line with its hour.
- **What is planned is not late.** A run that said at which hour it comes back was counted as waiting since the day it was asked for, so its queue was red for a week. It is planned until that hour, on every page, for alerts and for agents.
- **In the list of dashboards, a chart that found nothing is a dotted line.** It was drawn as one that is still loading.

## 2.0.2

- **What was in a query stays in your app.** An error of Drizzle, Knex, Lucid, Postgres or MySQL says the names and dates that were in the query. They are taken out before the error leaves, in Adonis and NestJS, and once more when Vigie receives it.
- **The secret of an address stays in your app, in traces too.** `secretPaths` masked it in logs and not in the steps of a trace. The value of `?token=`, `?client_secret=` or `?X-Amz-Signature=` is always masked, and `secretQuery` adds names of yours. In Adonis it takes `followQueries()` in `config/otel.ts`.
- **What a refusal says stays between your app and its caller.** "This number already belongs to Ada Lovelace" was sent with the request it answered. A request that is refused now says its code, and which fields were wrong. An error of your app, 500 and above, keeps its message.
- **And it stays there in traces too.** OpenTelemetry writes the message and the stack of an error on the request and on each step that it crossed. When the answer is from 400 to 499, Vigie now gets the kind of the error and the status only. A failure and a job keep both, masked as in their event. In Adonis it takes `followQueries()` in `config/otel.ts`: without it, traces still say them.
- **And in what your app logs.** Fastify and Adonis write a refusal down too, and pino or winston sent its words. Such a line now keeps its level, its time, its trace, the kind of the error and its status. Any other line is left alone. It works for what logs with OpenTelemetry, with nothing to change. Three lines still say all: one that your app writes about another error while it refuses, one about an error without a status, when the answer comes more than five seconds later, and one where your app puts the words of the error in words of its own.
- **An error of a provider keeps its words** when it made your app fail, or when nobody was asking: a 404 in a job, a script or a start was taken for a refusal of yours.
- **The name you give is kept.** An `operation` that your code says on a request or a job is no longer replaced by the name of the route or of the job.
- **Following a page no longer costs it anything.** The file of Vigie was loaded beside your app: on one public site, the first paint came 24 ms later. It now comes once the page is there, and Lighthouse gives the same figures with and without. What happens before is kept.
- **A call to another address no longer makes the page wait.** `traceparent` turned a simple `GET` to one of your `origins` into two round trips. While the page loads, such a call now leaves without it: you see it, and it is not linked to the server behind it. Calls to your own site, and those that ask for permission anyway, are linked from the start.
- **A visit that ends before that is counted.** On a slow phone, 2.0.1 did not know of someone who left in the first moments. One small call now says the page, where they came from, how long they stayed, the first figures and what failed.
- **Vigie is never why something goes wrong in a page.** With Vigie away, or a script in the page that fails, someone who left early gave your app an error of ours. A file that a blocker stops is asked for twice, and no more. With `base: './'` it is found wherever the router is. Headers that can be read only once reach your server.
- **A tag that you change or take away stays so.** Nuxt wrote the one of the build again when the page came to life. It is now in the HTML only.
- `inline: false`: for a page whose Content Security Policy refuses any script in its HTML.
- **An empty page is one clear thing.** It goes dark, and in its middle is what is missing, drawn, with the button that brings it. The block used to sit at the top, off centre, on a page as bright as a full one.
- **A list of issues says what broke, where and when.** Two lines each: the words of the error with its codes, numbers and values in their colours, then the job or the route, and when it was last seen. One that did not happen in the period no longer shows a 0 and an empty chart. The name of an operation, `tasks.run`, is no longer taken for the error: its code and the reason of your app are.
- **The page of a run is about one run.** A schedule that keeps one id for ever showed its last 200 runs as 200 tries. The page now has the tries of the run you opened, its own steps and its own lines, and the others stand beside it with how often they come. A trace, a line and an issue open their own run.
- **A schedule that ran is no longer said to be late.** A schedule that keeps one id counted as one run, the first of the day: Schedules showed every other time as missed, and "Finished" said 1 for a job that ran 1,433 times. Each time is now a run of its own, in Schedules, in the figures of a queue and in the list, where each opens its own page.
- **Signing in comes first.** Someone who was not signed in saw the empty app for a moment before the sign-in page.
- **What someone chose in a list stays in the page.** The button that opens a list shows the choice as its text, and a press sent it. It now says its place only.
- **Your server no longer gives `traceparent` to everyone it calls** while it renders a page: only to its own host, private addresses and your `origins`, as the page does.
- **A build with an address and no browser key sends nothing**, and says why. Each page made a call that was refused.
- **All the source maps of a build arrive.** The build stopped at the first 503, so where few are taken at once, two builds at the same time lost most of theirs. It now waits and sends them again, for a minute in all, and says how many it left behind.
- **Nuxt with `ssr: false` or `nuxt generate` has no server part of Vigie**, and nothing is sent while pages are drawn. `server: false` leaves it out elsewhere.
- `texts: false` in `@vigiejs/web`: no text of a button is read, only `data-vigie` names one.
- `addresses: 'public'`: a site that is one route, `[...slug]`, has its pages said by their path. `definePageMeta({ vigie: false })`: one page that stays out.
- **The data that Nuxt and Next.js load ahead of a click is no longer a call**, unless it fails: each link in sight made one, and they buried yours. It counts among the files of the page. `quiet: ['/data/']` does the same for files of yours.
- One build in several places: `vigie pages dist --env production --key vb_…` for files, `VIGIE_PAGE_URL`, `VIGIE_BROWSER_KEY`, `VIGIE_ENVIRONMENT` and `VIGIE_RELEASE` where a Nuxt server runs, and `changeTag` of `@vigiejs/web/tag` for a program that writes pages.
- The title of a job can say `subject` and `key`. `vigie.test()` shows only the fields that would leave.
- `followQueries()` of `@vigiejs/adonis`, in `config/otel.ts`: each request and each job says how many queries it made, how long they took, and the one it repeats.
- **A wrong `VIGIE_ANSWERS` no longer keeps the app from starting.** It says so in the log, and answers nobody.
- `vigie.test()` gives the app its connection back when it ends.
- `getActiveLogger()` of `@vigiejs/adonis`: the event going on, or nothing, for code that a script runs too.

## 2.0.1, 27 December 2026

- **A stop on a slow disk no longer stores the same lines twice.** After ClickHouse was away, a stop within the seconds it takes to write what had waited could store those lines a second time. Nothing was lost.
- **An agent that asks for the slowest traces gets them.** With live screens open, which last as long as the page, the answer could be empty.
- **Less is masked by mistake.** A UUID with many digits is no longer read as a card number, and `password:required`, as a form says it, is no longer read as a password.
- The page of an order whose step wrote no log no longer waits with a block of logs that goes away.
- An agent is told the version of Vigie it talks to. `vigie doctor` counts "3 alerts on addresses".

## 2.0.0, 27 December 2026

Every screen is new, and so is the way to write definitions. Your data, accounts, keys and V1 definitions carry over. So do the charts and alerts that name something of them: they keep their figures and their past once you move those definitions to your app, and `vigie apply` lists them.

**Coming from version 1:** [try the upgrade on a copy](https://vigie.chronicstone.dev/docs/upgrade/preflight) while your server runs, then [upgrade](https://vigie.chronicstone.dev/docs/upgrade/upgrade). There is a [way back](https://vigie.chronicstone.dev/docs/upgrade/rollback).

### What you may have to change

- **Agents.** About a hundred MCP tools became [eleven](https://vigie.chronicstone.dev/docs/reference/mcp). Instructions that name an old tool need [the new name](https://vigie.chronicstone.dev/docs/upgrade/names).
- **Alerts, with `VIGIE_ENVS` in your own order.** They watch the first environment of the list, and no longer always `PRD`. To name another, set `VIGIE_ALERT_ENV`.
- **Pages without a server that sends.** Anyone can read the key of a page, so a page no longer makes a release by itself. [Declare it from your CI](https://vigie.chronicstone.dev/docs/install/deployments). Its metrics are now under `page.`.
- **Commands in the container.** `bun cli/vigie.ts backup` is now `vigie backup`. The server is one executable.
- **Words.** A task is a job, a process is a flow, a problem is an issue, and monitors, objectives and rules are alerts. Old names still answer: [the list](https://vigie.chronicstone.dev/docs/upgrade/names).
- **Names of people.** Seeing them is a right of its own. People who had access keep it; for someone new, it depends on the role you give.
- **`VIGIE_TRUSTED_PROXIES`, behind a proxy of your own.** Name it there, or everyone who signs in shares one limit of tries. The Caddy of `deploy/install.sh` is known by itself.
- **What pages send.** Their key is public, so they have a share of their own: 12 MB as rows for each request, 20 new issues a minute, times from two days back to five minutes ahead. Past it they are told to wait, and what your servers send is taken. [The limits](https://vigie.chronicstone.dev/docs/reference/otlp#limits).
- **The same error in a page and in a server, under two names, is two issues.** A page can no longer change the issue of a server, nor bring it back.
- **Large batches.** One request holds 16 MB, unpacked. Past it the answer is a `413` that says so. The packages of Vigie cut what they send by themselves, and an exporter of OpenTelemetry stays far below unless its batches were made larger.
- **An agent that starts for the errors of a page.** Its trigger must name the service of that page: anyone can send errors as a page. Channels are told as before.

### What you need not change

- **Definitions.** `defineAlert` and the others work through all of version 2, from the same folder. `vigie upgrade` writes them the new way when you want.
- **Apps.** What `@vigiejs/adonis` and `@vigiejs/nestjs` 0.1 send is read as before. With 2.0 every function you call is still there, and jobs of `@adonisjs/queue` and BullMQ are seen without a line of code.
- **Keys, roles and links.** Every key works, everyone keeps the rights they had, and old links open the page that took over.

From here on, Vigie and its packages have one number: use the same everywhere.

### Follow one thing

- An order, a customer or any id has a page: its requests, its runs, what it waits for.
- A flow says who waits at each step, who is late and who is stuck.
- A blocked queue comes first, with what blocks it and how many wait behind.
- Drag over slow traces to see what they share against all the others.
- A new issue, one that came back or an alert can tell a channel or [start your agent](https://vigie.chronicstone.dev/docs/react/triggers): T3 Code, Claude Code or any address. What an alert tells today is kept.
- An issue gives its cause, who it touches, the release it came with, and proof when a fix holds.

### See what people see

- `@vigiejs/web`, one line in `vite.config`, `nuxt.config` or `next.config`: page views by route, vitals with the element responsible, errors in your own files, clicks that do nothing, and one trace from a button to the database.
- **Web** says who visits your site: visits and views, where they came from, their country and device, what they saw, where they stopped, and how many reached the end of your flow. Open a visit and read it page by page, with each press, what it called and what broke. No cookie, no address kept, nobody known the day after.
- What a server did to make a page: loaders by name, render, first byte, stream, and where the browser disagreed.
- Source maps for servers too, and one that arrives late still puts the issue right.

### Write it in your app

- `npx @vigiejs/cli init` finds your apps, whatever they are made with, and connects them with one yes in the browser. `npx @vigiejs/cli deploy` is the one line of your CI: the release, your definitions, the source maps.
- `node --import @vigiejs/sdk/register` follows Express, Hono, Fastify, `Bun.serve` and any other server on Node.js or Bun.
- One file, `vigie.ts`, names what Vigie already sees: jobs, routes, pages, calls and errors, by your own classes and routes.
- A flow follows an order through its steps and says who is stuck, or a visit and says how many reach the end.
- An alert reads as a sentence. The same one keeps a share over a month, sets a limit inside each request, divides one metric by another, or asks for an address every minute.
- An alert knows when Vigie itself could not hear. After a stop it says "Not known" and tells nobody, where version 1 said that a job was late or that an error was over.
- Events with a type, for what only your code knows. The same package works in a server, a worker and a page.
- The customer is said once, and every request, job and event has it.
- `vigie check` tries it on what your app really sent. `vigie apply` uses it without a restart, and keeps every version.
- `vigie` on your machine follows your file: save it, and the open page changes.
- `vigie upgrade` writes your definitions of version 1 this way, and `vigie export` the alerts made on the pages.
- Buttons run in your app, through a signed call. Vigie never holds your code or its secrets.

### Compose a dashboard

- Drag a metric onto the board, and the others make room. Pull any line, a corner or the bottom of a row. Everything has a key, and one step back.
- What you change is a draft that only you see, on every computer you use. Save stands on what somebody else saved meanwhile, and every save is a version you can go back to.
- An agent drafts with you: it reads the numbers of its own charts, each thing it does shows at once on a row of its own, and one arrow takes it back.
- A question you ask often becomes a metric, for every chart and for agents. When your code names the same one, you see both and choose.
- What OpenTelemetry sends has a name you would say, "Database connections", and its own still finds it. Split by release, the newest one stands out.
- A phone has its own order. A dashboard goes to another project, or to a file and back.

### Who may do what

- Projects, roles and rights, for all environments or some.
- Sign-in through your company or your app, two-factor that an owner can turn off for whoever lost their phone, invitations, and an audit log of every change and refusal.
- Ten wrong passwords close an account to whoever guesses, from as many addresses as they like, and not to the browser its owner uses.
- Agents sign in as the person who uses them, and ask before they change something.

### What comes in

- An app that only sends OpenTelemetry traces has its requests, routes, issues and jobs, [without a line of code](https://vigie.chronicstone.dev/docs/install/otlp).
- The outbox of `adonis-outbox` and `@nestjs/outbox`, [without a line of code](https://vigie.chronicstone.dev/docs/install/outbox): its messages are runs like the others, with their tries, schedules, switches, what they sent, and what came twice. When the app allows it, they are queued again, cancelled or turned off [from Vigie](https://vigie.chronicstone.dev/docs/install/outbox#act-on-a-job).
- An app that has OpenTelemetry, Sentry or Datadog already keeps them: Vigie [stands beside](https://vigie.chronicstone.dev/docs/install/beside), whichever starts first.
- Events wait on disk when ClickHouse is away, and go in when it is back.
- JSON lines, the Sentry SDK, heartbeats for cron jobs, release markers and source maps, besides OpenTelemetry.
- Secrets are masked in text as well as in fields.

### On a server

- **1 GB of memory and one processor are enough** for 10 million events a month. Vigie looks at the machine at each start and takes what fits. [What to expect](https://vigie.chronicstone.dev/docs/run/small).
- **ClickHouse lets go of memory after a burst.** It kept what it had merged for eight minutes, and could end up refusing everything.
- **ClickHouse writes only what goes wrong in its own log.** It took up to 11 GB of disk.

## 0.1.1

- The types of a task's outcome are the same whatever sent them.

## 0.1.0

- First release.
