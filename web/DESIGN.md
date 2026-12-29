# How Vigie looks, and where each thing is defined

One rule stands above the others: **a thing is drawn in one place.** A page says what it shows and never how it looks. If a page needs a look that the kit does not have, the kit gets it first, then the page uses it. A look written in a page is a look the next page will forget.

Each rule below says why it exists, the piece that carries it, and the check that keeps it. **By eye** means that no test sees it: whoever draws the screen answers for it (section 11). See every piece alive, with its states, on `/kit`.

| Layer | Where | May contain |
| --- | --- | --- |
| **Tokens** | `src/kit/tokens.css` | Every colour, size, space, height, radius, time. Nothing else writes one |
| **Pieces** | `src/kit/*` | How one thing looks and behaves: a name, a row, a button, a chart |
| **Patterns** | `Sheet`, `Split`, `Narrow`, `Bar`, `Parts` | How a whole page is laid out: section 2 |
| **Pages** | `src/<area>/*`, `src/routes/*` | Which pieces, with which data, in which order. No colour, no font, no space in px, no row built by hand |

## 1. Before drawing: why does someone come here?

Write five lines first: who arrives and in what state; their one question; the answer, as one would say it aloud; the proof, one drawing chosen for this case; the next move, placed **on the thing it acts on**.

Then delete. For each word, figure, line and button: what does the person do differently because this is here? Nothing: it goes. Not into a menu. It goes.

**A sentence is how you think, never what you print.** Print the name of the thing, its state as a tag, figures. A verb belongs on a button, or in a message that leaves Vigie. Test: read only the words of your screen aloud. If it sounds like prose, draw the answer instead.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| No sentence as a title or a head of column: three words at most | Every screen that was refused opened on a sentence, every one that was liked has none. A sentence is read, a drawing is seen | `Block title` + `Tag`, `ObjectHeader` | `kit-only`: sentence |
| A fact is said once on a screen | The second time it is noise, and one looks for the difference | The row, or the rail beside it: not both | By eye |
| One truth, one number | A wait of 2 h 37 min in a block and of 1 h 5 min under it: nobody believes either. Two figures that differ have two names, or come from one read | One answer of the server feeds both | `home.test` for what waits. The rest by eye |
| An action stands on the thing it acts on | At the end of a panel, one has to guess what it does | `Block actions`, `Table actions`, `ThingMenu` | By eye |
| Nothing is drawn because there was room | An element that changes nothing for the reader hides one that does | None: it goes | By eye |

Refused on sight: a title that repeats the row just clicked, pairs of label and value where a drawing would answer, a column that says the same thing on every row.

## 2. The structure follows the task

One style, several structures. A grid of blocks suits a dashboard, where one watches. Reading a trace, searching in logs and sorting issues are other tasks, so they have other outlines. Test, by eye: hide the menu, and the outline alone must tell a trace from a log stream from a dashboard.

| Pattern | For | Outline | Learn from |
| --- | --- | --- | --- |
| **Board** | Home, dashboards | Ruled blocks on 12 columns, many charts | Monocle, Rybbit's landing |
| **Reader** | A trace, a run | The timeline is the page, an inspector beside it | Honeycomb, Perfetto, Chrome's Performance panel |
| **Stream** | Logs | Lines from edge to edge, one search field, a strip to pick a time | Vercel Logs, Axiom, Datadog Live Tail |
| **List** | Traces, runs, alerts, issues | The question on top, rows that sort, the chosen one readable beside | Linear, Superhuman |
| **Record** | An issue, a customer, an incident | Read from top to bottom, one main column, a quiet side | Linear |
| **Console** | Queues, workers | Queues on the left, their work on the right, acts that say what came of them | Temporal, Trigger.dev |
| **Canvas** | The map | From edge to edge | |
| **Workbench** | Explore, an alert, a trigger, a chart of a dashboard | The question on top, in one order everywhere; the answer changes as you choose | Hex, Axiom |
| **Form** | Settings | Blocks, one for each subject, with its settings at their foot | Vercel, Linear |

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| A question is asked one way: **Show, Only, Split by, Against**, then what is its own (Drawn as, Limit, Then) | Learned once in Explore, it is known in a dashboard, an alert and a trigger | `Question`, `QuestionPart`, `Cell`, and `src/question/` | `kit-things.e2e` |
| A thing has the same five actions, in the same words: **Open, Only this, Compare, Alert me, Add to a dashboard** | What one can do with a route does not depend on the page it is met on | `ThingMenu`, `lib/subject.ts` | `kit-things.e2e`, `say.test` |
| What the reader chose is in the address | Back works, and a link shows what its sender saw | `useAddress(Route)`, `useStep` | `kit-only`: patch, address |
| A list and what holds beside it scroll apart, and the list keeps its place | One compares ten rows without losing the tenth | `Split`, `Narrowed` | `kit-only`: scroll |
| The traffic is the drawing of the map | Boxes around it hid what is broken and what it pulls down | `src/map/` | By eye |
| **On the map each row has one road over it and one under it**, and the wires drop from them into the blocks. A block that is pointed at shows its own | A wire for each pair was a web nobody could follow past ten services | `src/map/plan.ts` | `map-plan` |

## 3. The surface

A dark canvas, and on it separate blocks: one flat ground, an edge of 1 px, corners of 5, 12 px from one to the next. By day the canvas is grey and the blocks are white. Nothing is lit, sunken or shaded; only what floats has a shadow.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| **Separate blocks, 12 px apart**, and as far from the side of the page. On a phone 8 | Each thing is seen whole at once, and the eye finds where it ends | `Sheet`, `Split`, `Parts`: `--k-between` | `kit-tokens`: a radius, a space. The rest by eye |
| **On a phone a list is not one block**: its tabs, its search and its rows are blocks of their own, and so is each group of rows, without the names of the columns | Under one frame the tabs, the search and five groups were one long box, and nothing said where a group ends | `Block list`, `Table group`: they do it themselves | By eye, `page-waits` at 375 |
| **No box in a box.** A chart, a table, a piece of code goes to the edges of its block, and the block cuts its corners | A second frame costs 40 px and says nothing | `Block`, and `Pad` for words alone | By eye |
| **A header of 44 px, its buttons of 27 at 8 px of three sides**, 6 between two of them | The button is part of the header, not a thing put on it. An uneven edge is seen before the words | `Block actions`, `Bar`: `--k-around` | `kit-tokens`: only the steps |
| **Tabs are cells of the header**, from its first pixel to its line, in the place of the icon and the name | They cut the block they are in, and nothing else | `Block tabs`, `Tabs` | By eye |
| **The top of a page about one thing is one block**: its name and what can be done, its facts, then its pages as cells | What stays true on every page of it is over them, and the top bar only says where it is | `ObjectHeader` with `facts` and `tabs` |
| **A list fills the window and scrolls inside its block**: its search, its tabs and the heads of its columns stay | One never loses what the figures are, nor the way to find | `Block list` with a `Table` | `places`: what slides |
| **A group of rows has a head**: a square, a name, how many, one fact at most, and it folds | "Active 3" says at once what forty rows do not | `Table group`, `Lines headed`: `GroupHead` | `kit-things.e2e` |
| **Hovered and chosen are two grounds**, and neither has a bar at its side | A thick line looks like an alarm, and one ground for both hides which one is open | `Table selected`, `Line isOn`: `--k-hover`, `--k-selected` | `kit-tokens`: a bar at an edge. `kit-only`: chosen |
| **What is wrong is said by its block**: the header is washed in coral, and the buttons on it keep an edge alone | One looks at the block before one reads its words. A whole block in coral cannot be read | `Block tone="bad"`, `ObjectHeader tone="bad"` | By eye |
| **What is pressed has an edge**, what is filled in has the darkest ground | Flat, a button without one is a word | `Button`, `Field`, `Select` | `kit-only`: button |
| **One left edge and one right edge in a block** | The eye goes down one line. An edge 3 px off reads as a mistake | `--k-edge`, held by `Block`, `Table`, `Lines`, `Pairs`. A first cell under another keeps it too | `kit-tokens`: only the steps 1 2 4 8 12 16 20 24 |
| **Air**, and no block that is empty for half its height | An empty half is the wrong block, or the wrong neighbour | `Sheet`: a row is as high as its highest block | By eye |
| **One white button on a screen**, for the next move | Two of them are a question put to the reader | `Button kind="primary"` | `looks`: two main buttons |
| **Settings is drawn in the blocks of the app**: one block for each subject, its people, keys or roles in rows, and what is chosen of them at its foot. What is chosen holds at once, so no section has a Save | It is a page of the same app: what is there is seen before what is set | `Block`, `Things`, `Setting`, `AtFoot`, `NothingYet` | By eye |
| **A place without room is laid as on a phone**, whatever the window: a list beside a rail, figures beside a list | The window is wide and the column is not: two rows fell on one another, a note was cut | `Table` (tight), `Figures`, `Reached`: they ask the room they have | `looks` at 1100 and 768 |

## 4. Type

Host Grotesk for words, Geist Mono for code. Body 14, small 13, caption 12 for the heads of columns, tags and axes. Then one size for one thing: a dialog 16, the thing a page is about 18, a page with one thing on it 22, a figure 26, and the one figure a page opens on, over its chart, 40. Only the letters of a face are 11, and the field of a phone 16. Weight and colour make the order, not size: 600 for a name, 500 for a row, 400 for the rest. `--k-text-*`.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| No other size, two faces | Every other size was a page that wanted to shout | `tokens.css` | `kit-tokens`, `looks`: size, fonts |
| Mono is for what a machine reads: code, a route, a statement, a job, an id, a version, wherever it stands. Never a person, a service, a label | The face alone says "this is code" | `Read`, `Ident`, `Name`, `Code` | `kit-only`: mono. `looks` |
| **Nothing is cut that has room.** A figure never, a name only when its line is full | "usr_lina_pe…" beside 200 px of nothing says that nobody looked | `Table` gives the room to the names, `Reached` and `Pairs` to the longest one | `places`: cut |
| **A name of code is cut before its last letters**, a statement at its end | `/v1/orders/…/checkout` is told by its end. A statement is told by how it begins: cut in the middle, it reads as nothing | `Ident`, `Ends` | `places`: cut |
| A request to answer is whole: what is wanted in the title, on two lines if it must, and why under the figure | Nobody can allow what they cannot read | `Block asks` | By eye |
| **A short name never breaks in two.** When a tag and a button squeeze it, the name takes the line, what changed goes under it, and the action becomes an icon | A name in two halves is read twice | `Lines`, `Things`, `ObjectHeader` | `looks`: breaks in two |
| The rows of one list have one height | A list is scanned; a taller row says "look here" without meaning it | `Table`, `Lines` | `looks`: row |
| **A line of a log is one line of 24 px, with a hairline under it**, and it opens in a drawer: what happened, where it broke, where its time went, then its fields | Two lines each and half of them are out of the window; none at all and the eye slips from one to the next | `Table dense`, `Over` | `looks`: row |
| **What is used beside any page is one panel**, a block over its end, as high as what it says, then to the foot of the window. The bar stays whole. On a phone it comes up from the bottom | Ask Vigie had a frame of its own, over the bar, and the page of a link opened behind it | `SidePanel` | By eye |
| **One kind of event is a filter of Logs**, never a page of its own. Its median and its slowest 5% go in the header of the chart, what sets it apart in the lists on the left, what is unusual in one of them first among its fields | Two drawings of one list are learned twice, and drift | `logs/spread.tsx` | By eye |
| In a narrow list each thing has two lines: its name and a figure, over a drawing and a few words | Four facts of forty things are compared in 340 px | `TwoLines`, in a `Table` with `pair` | By eye |
| `gpt-5.5` and `python3.12` are one word | A dot in a number separates nothing | `names.ts` | `kit-names` |

## 5. Colour

**The interface is quiet, what is read is not.** Black and white everywhere makes every line weigh the same.

| Colour | Means | Never |
| --- | --- | --- |
| **Blue** | It is data, you chose it, it can be followed | A kind of thing: the shape of the icon says the kind |
| **Coral** | Wrong now | Decoration, a button, a deletion that went well |
| **Amber** | Late, or soon wrong | A category |
| **Green** | It is well, it is live, said as one state | Every row that is fine |
| **White** | The one thing to look at: the next move, the longest bar, the limit | Everything |
| **Greys** | Three levels: words, second words, quiet words | A word that must be read, in the faintest one |

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| No other hue in the interface, none for a category. The series of a chart have theirs, and the words of code | With a colour for each kind, the coral one no longer stands out | `PixelIcon` says the kind by its shape | `kit-tokens`: one blue, one coral. `looks`: hue |
| Coral is only for what is wrong now | One that shouts all day is not seen the day it matters | `tone="bad"`, `tinted` | `kit-tokens`, `looks`: hue |
| Five words for a state, the same everywhere: `bad`, `warn`, `good`, `new`, `quiet` | A state that is amber in a list and coral in a header is two states | `Tag`, `State`, `GroupHead` | The types |
| A word in a colour is not of the colour of drawings: by day it is darker | The blue of the icons is 4.2 to 1 on a grey, and a word needs 4.5 | `--k-blue-ink`, `--k-bad-ink`, `--k-ok-ink`, `--k-warn-ink` | `reading-themes`, `kit-tokens`: words in the blue of drawings |
| A colour is never the only signal | One man in twelve does not see it | `State`, `Tag`, `Level`: the word is always there | By eye |
| Every word can be read: 4.5 to 1 | Quiet is not faint | `tokens.css` | `reading-themes`, `looks`: faint |

### Reading: each kind of code has its own theme

**Set with the material on 28 December 2026.** Highlighting is a visual cue: it tells a statement from a payload, and a GET from a DELETE, before a word is read. One set of inks, each always for the same part of code, so that what is learned in a list holds in a trace.

| Kind | Its words, on dark |
| --- | --- |
| **HTTP method** | GET `3DDC97` · POST `F5B84C` · PUT `58AFFF` · PATCH `C084FC` · DELETE `FFFFFF` · HEAD, OPTIONS `A1A1AA` |
| **Path** | what leads there `909199` · what varies `5FE3F0` · the last word `FFFFFF` |
| **Status code** | 2xx `3DDC97` · 3xx `58AFFF` · 4xx `F5B84C` · 5xx `FF8597` |
| **Level of a log** | error `FF8597` · warn `F5B84C` · info `7DD3FC` · debug, trace `909199` |
| **SQL** | keyword `F472B6` · table `7DD3FC` · column `F4F4F5` · function `C084FC` · string `4ADE80` · number, parameter `FBBF24` · operator `A1A1AA` |
| **JSON** | key `7DD3FC` · string `4ADE80` · number `FBBF24` · true, false, null `C084FC` · marks `909199` |
| **Code, a stack** | keyword `F472B6` · function `C084FC` · type `5FE3F0` · name `7DD3FC` · string `4ADE80` · number, line `FBBF24` · file `FFFFFF` · folder `909199` |
| **A call to a company** | the company `FFFFFF` · what it was asked `C084FC` |
| **Cache** | command, what varies `7DD3FC` · key `F4F4F5` |
| **Shell** | command `4ADE80` · option `7DD3FC` · the rest `E4E4E7` |
| **Job, queue, event, field** | family `7DD3FC` · last word `FFFFFF` |
| **Host** | what stands before `909199` · domain `FFFFFF` |
| **A figure in a line of log** | `FBBF24` |

On light: the same hue, dark enough for 4.5 to 1.

- **Always in mono**, in a list, a trace, a rail, a title: that is half of the cue.
- **A statement is in small letters**, `select from cart_line`, and reads the same in a list, a trace, a title and in full.
- **For words of code only.** Bars, buttons, links and icons stay blue, and coral stays for what is wrong. A DELETE is white, and never on a coral ground.
- **A recorded field has its own look**, in the drawer of a line, on a chip and over a column: its name in grey, its value in white, both in mono, what went wrong in coral, why it was refused in amber. A method, a route, an address, a statement, an answer and a release keep their inks there. `FieldRows` and `FieldName`, asserted by `reading.ts`.
- **An id, a commit, a trace** are in mono and in no ink: they have no parts to tell apart. An e-mail is a person's.
- **One word alone is a name of code when it is written as one**: `request_id`, `durationMs`, `STRIPE_KEY`. A plain word, and a name like GitHub, is not.
- **What people wrote stays in the ink of words**: a person, an alert, a step called "Pay".

**A page never inks.** It gives a piece its string: `Lines`, `Table`, `Block`, `Timeline`, `Named`, a menu, a tooltip, a legend, the title of a page all read what they are given, through `nameIn`. In a tag of its own a page says `<Read>`, `<Ident>`, `<Recorded name>` for a field, or `<Code>` for more than a line. `as` says what the text alone cannot: `sql`, `address`, `cache`, `release`, `error`. A figure's units are grey, both of them in 1 min 54 s: `Amount`, `withUnit`. `/kit` shows every kind once, short and long.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| One ink for one part of code, on every page | A second palette would have to be learned again | `reading.module.css`, `highlighter.ts` | `reading-themes`: the table, value by value |
| Every list of queries has the inks of SQL, on one line as in full | One row in eighteen in colour looks like an alarm | `Name of={{ is: "query" }}`, `CodeLine` | `looks`: a word of code in plain ink |
| Every word of code, wherever it is: a menu, a dialog, a panel, a field that is typed in | One that is left out looks like a mistake | `Read`, `Pick`, `Amount` | `code.e2e`: every address, all it opens, with the hardest data, on both grounds |
| A page never inks | A route in two colours on two pages would say two things | `nameIn` in every piece | `kit-tokens`: no page inks. `kit-only`: plain names |

## 6. Drawings

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| A chart is stepped and touches the edges of its block | A curve between two minutes invents what happened there | `Chart`, `StepArea` | `kit-chart` |
| **A zero has no unit on a scale** | Nothing is nothing in every unit, and `0 ms` under `2 ms` is one more word to read | `Chart` | `kit-chart` |
| **A page that opens on its figures does not wait for its chart**: the figures come first, the place of the chart is kept to the pixel | What draws a chart is 13 KB, and there only one block of the page is one | `ChartAfter` | `page-waits.e2e`, `movement.e2e` |
| **A flow says at each step who came, day by day, and who stands there**: a column of squares for each day, then one square for each that waits, an edge, or gave up, whole, with the cause beside the count | A slab as high as its figure said the figure twice, and neither when nor why | `Reached`: lanes over a whole block, `rows` in a third of one, `fan` when the others begin where the first ends | `/kit#lanes`, `flows` |
| **One lane for each thing that was waited for, all on one scale**, however often it was asked: forty queries of one table are one lane | A line for each call was forty lines that said the same, and hid the one that took the time | `TimeLanes` | By eye |
| **One way to draw an amount**: a soft fill and a bright line of 2 px at its end. A curve, a bar of time | A full bar beside a soft curve shouts, and nothing in it is louder than the other. The figure leads, not the paint | `Chart` (bars), `StepArea` | By eye, on `/kit#moments` |
| A mark carries its label, a chart its scale | A dot without a word is a riddle | `Chart` `events`, `limit` | The type of an event asks for it |
| **What happened is one dashed line with its name, or no line**: only on the page that is about it. Elsewhere the cursor says it | Releases were grey lines through every chart, and nobody knew what they were | `Chart names` | `kit-chart`: a name without room has no line |
| The highest step is white and says its time and its figure, when it stands a quarter over the others | One place to look at first, and the scale is read from it | `peakOf` | `kit-chart` |
| **A chart over a list is low, and its drawing takes the height** | Its scale and its words took half of 88 px, and an hour of lines was a flat ribbon | `Chart low`: the highest touches the top, two marks under it, errors and warnings are blocks on the ground, dots stand where there is more than usual | `chart-tens`: two marks, none over the highest |
| **Bars begin after the numbers of the scale**, curves and steps go under them from edge to edge | A bar has a gap beside it: a digit on top of it cuts a dark hole in the drawing | `Chart kind="bars"` | `kit-chart` |
| **Of several lines one is read**: the one under the mouse, on the chart or in its table, else the one picked there, else the first. It is over the others, on its dots, with its highest step said on it; the others keep their full ink, each clear of those under it. 42 steps at most | Seven routes over 144 steps were a hedge: none could be followed | `Chart lead`, `Table onPoint`, `useRead` in Explore | `kit-chart` for the steps. The rest by eye |
| **Thousands of things are dots on one grid of squares**: what is read in blue, those like it in light grey, all the others in dim grey. What they were chosen by is a dashed line, its value in the scale | Three hues for three groups hid the one that was asked for, and figures stood over the dots | `Scatter` | By eye, on `/kit#things` |
| What has no figure is not in the legend, and a machine is red when it fell beside others that go on | "Busiest No data" names nothing, and red on what only stopped with everything else is a false alarm | `Chart` | `home.test` for the machines. The legend by eye |
| A share is compared from one left edge, in a column of its own | Behind the words, a bar fights with them | `Compared`, `Meter`, `Shares` | `kit-only`: bar |
| A list from the most to the least stands on its shares: a pale ground behind each name, the figures at its end | The order and the distance are read at once, and the name keeps the whole line | `Ranks` | By eye, on `/kit#visits` |
| What somebody did is drawn on one scale of time for the whole list. What has no room folds into "+12", never what broke | One looks for the visit that broke: folded away, it would look like any other | `Trail` | `web-screens` |
| The bar beside a limit always means the same thing: how close | Full must not mean good on one page and bad on the next | `LimitMark` | By eye |
| What fired 142 times is one line: how many times, on which days, how long in all. Each time is in the rail | A hundred identical lines hide the one that differs, and nobody counts them | `firedOf`, `MiniBars` | `alert-fired` |
| What comes back is drawn by day and hour | "Each hour from 6 to 19, never on Sunday" is the cause, and no list says it | `Hours` | `alert-fired` |
| No drawing where a word or a figure is enough | A chart is there because it answers, not because there was a hole | `Measure`, `Tag` | By eye |

## 7. Controls

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| **One control per setting**, always at the same place: its name, a fact, and at the end the list that changes it. A thing that opens says its state under its name | A switch, a button and both on three rows that follow is rough: one reads the control and not the setting | `Setting`, `Things`, `Select` | By eye |
| On, off, test, edit, remove are inside what opens; adding is in the header of the block | A row says what it is, and its page does the rest | `Things`, `Block actions` | By eye |
| A list, or several lists in one block, are cut by `Tabs` in its header, a view in a bar by `Segmented` | Two looks for two things, and never two for one | `Tabs`, `Segmented` | `kit-only`: raw |
| A limit is set where it is seen, an order by hand | A number in a field does not say how often it would have fired | `Chart limit.onMove`, `Order` | `kit-things.e2e` |
| **A question is one line of cells**: "Show: Requests", "Only: All", "Split by: Route". A cell opens what sets it. How the answer is drawn stands at its right end, `end`: a `Segmented` whose choices have an icon | It is read as the sentence it is, over the drawing that answers it | `Question`, `Asks`, `QuestionPart` | `kit-things.e2e` |
| **An icon is nine squares by nine**, for what a thing is as for what is done. Only the caret of a list is a line | One hand drew them all | `PixelIcon`, `Icon` | `kit-only`: raw |
| In a table a choice is words and a caret | Ten boxes in a column are a wall | `Pick`, `Select` in a `Table` | By eye |
| **What is on is blue, what is not is an outline**, in a box to tick as in a switch. One that is set in code keeps its state at half strength | It is seen from the other side of the room, and nobody presses what cannot be changed here | `Checkbox`, `Switch` | By eye |
| A menu offers only what has an answer: on a page about visitors, the services that have some | One picks a service and gets an empty page: the menu said it was there | `BarServices` | By eye |
| **A form is a dialog**: labels above the fields, Cancel and one white button. In Settings it has no icon, unless its thing has one of its own | It is a short stop, and the page behind says where one comes back | `FormDialog` | `kit-things.e2e` |
| **The main button always answers**: it says what is missing, it is never asleep | A grey button does not say why | `FormDialog`, `Button working` | `kit-only`: asleep. `kit-things.e2e` |
| Controls side by side have one height: 32 in the top bar, 30 in the header of a block | A bar of three heights looks unfinished before one has read it | `--k-control`, `--k-control-in` | By eye |
| Everything can be done from the keyboard; a list is one stop for Tab | Twenty rows are not twenty stops | `Table`, `Lines`, `Ticks`, `useOneStop` | `kit-things.e2e` |
| **Every place has its key after `g`, and it says so**: the sidebar, the search and the list on `?` are drawn from one list | A key that is written in two places is wrong in one of them | `places.ts`, `key-list.tsx` | `hands.e2e` |
| What is copied says "Copied" where it was pressed | A toast at the other end of the screen is not seen | `CopyButton`, `useCopied`; `copyText` from a menu, which is gone | `kit-only`: copy |
| **What was pressed and refused is said in its block**, with `Try again` when that can help and a way to put it away. Never at the other end of the screen, never over the page | A message in a corner is of nothing one can point at, and it is gone before one has read it | `onError: refused`, `refuse`, `useRefusal` in `Block`, `ObjectHeader`, `Dialog` | `little-to-say.e2e` |
| **A button at work keeps its width**: three squares take the place of its icon, or lie over its word | What stood beside it moved under the pointer | `Button working` | `little-to-say.e2e` |
| **A phone gets the same things, never fewer**, in one column. A second line takes what had no room, a rail comes up from the bottom | What was hidden is what one needed at 3 in the morning | `Table` `phone: "under"`, `Split`, `Bar` | `looks`, `places` and `little-to-say.e2e` at 375 |
| **The top bar says where one is, then in what the page is read**: the path at the left, and at the right the environment, the services, `Live` and the period, at the same place on every page. It lies on the ground, without a fill or a line | One looks for the period where it was on the page before | `TopBar`, `Crumbs` | `places` at 375, `little-to-say.e2e`: the longest period |
| **On a phone the bar has one order and one shape on every page**: the search, the environment as its square, the period, the menu, and last what one makes here, as a plus. A period picked by hand is a white clock where its days have no room | The buttons changed place from one page to the next, and the thumb does not look | `TopBar`, `Find`, `BarNew` | `places` at 375 |
| **The environment is a square and its name**: green where a mistake is felt, amber for the others. With only one there is none | One reads a page knowing where it is from | `EnvironmentSwitch`; short of room its name goes and its square stays | `places` at 375 |
| **The pages of a place are in the sidebar**, on a rail under the place that is open. Settings puts its rows in the same sidebar, with the way back at their top | Two menus on one screen are two places to look | `Side`, `places.ts`; on a phone and beside icons they are a row under the bar | `places`, `page-waits`: the menu stands where it stood |
| **A list is searched from its own header** | In the bar it looks like the search of everything, which is one line away in the sidebar | `Find` in the `Bar` of its block | By eye |
| **One More menu on a page, at the end of the top bar where that bar folds.** It never stands alone under a title, and takes what the bar has no room for: `Copy link`, `Live`, the services | Two "…" are two places to look, a row for one button is a hole in the page, and a button over the name of the page is worse | `ObjectHeader menu`, `BarMenu`, `OwnLink` | `places` at 375, the header of a thing |
| **The buttons of a block stay beside its name on a phone.** A second name, a file or an error, goes under the first: `Block under` | Alone on a line a button looks lost, and three blocks of one kind had three headers | `Block under`, `Broken` | `page-waits` on the page of a release, to its end |
| **A name is said once on a phone**: the page has it, the bar says where back leads. Slid out of sight, it comes back in the bar | The same words twice, one under the other, are a line lost on the smallest screen | `ObjectHeader`, `Crumbs named` | `places` at 375, the header of a thing |
| **Another page opens at its top, Back finds a page where it was left**, and a filter, a row or a period moves nothing | One presses a row far down a list and lands in the middle of a page one has never seen | `router.tsx`: what slides is `#main`, `data-scrolls` and a long `Table` | `places`: what slides |
| **The same room over a name, under it and under its buttons** | Uneven, a header looks unfinished before one has read it | `ObjectHeader`; its buttons are `actions`, and without one there is no row | `places` at 375, the header of a thing, 3 px at most |
| A sheet that comes up takes the focus itself: a ring and a label are for who came with the keyboard | A lit Close button is the first thing one saw | `Split`, `popups/drawer.tsx` | By eye |
| **What is read of a row opens over the end of its list**, 620 px wide, and the list goes on being used: its search and its filters keep to the room that is seen | One reads ten lines in a row without losing where they stand | `Over`: `Happened`, `BrokeAt`, `Section`; under 1100 px it covers the page | `hands`: a line in the logs |
| **Every value recorded is a filter**: a press keeps what has it, the same press lets it go, Back undoes the last. `Without`, `Open` and copy come under the pointer | One wants "all of this customer" the moment one sees a customer | `FieldRows`; the filter is a `Chip of="route.pattern"` in the header of the list | `hands`: any value of a line |
| A value stands beside its name, never at the other end, with no rule between two. Over 25 fields the technical groups are folded | The eye loses the line on its way across | `FieldRow` | By eye |
| Where time went is one bar and three rows, whatever the trace: the third gathers the rest | 5,000 steps take the room of five, and what is under it stays where it is | `TimeSplit` | `line-about` |

A rail needs 900 px. Below, a `<Split>` is one column: the blocks about one thing follow under it, and what a list shows of a row comes up from the bottom. `useSlim` says the same to a page that has a key or a button for it. Down to 860 px three thirds stay thirds and two are halves: only what stands beside a wide block goes under it, and a list of names (`<Block names>`), which would be cut, has the whole line.

## 8. Waiting, arriving, moving

**A wait shows the thing that is coming, not a grey box.** Each piece draws its own wait, with its own sizes, so it cannot lie and nothing moves by a pixel when the answer comes. A chart waits as a chart, a trace as a trace, the map as the map. There is no general skeleton and no spinner in place of content.

- **What is known shows at once**: titles, names of figures, heads of columns, the hours under a chart, the lines of a scale. Only what is asked for is empty.
- **An empty place has the shape of its content**: a verb then a path, a bar at the right, a figure under its name, the steps of a trace on their lanes. As many rows as last time.
- **Block for block.** A page writes its blocks once, and gives each piece `waiting` until its answer is here: it never has a second drawing for the wait.
- **What cannot be known is remembered.** How many rows a list had, which blocks the page had: `Lines`, `Table`, `Things`, `Timeline`, the counts of `Tabs`, the end of a header keep it by themselves, a page with `usePlan("home", data && planOf(data), first)`. Counts, shapes and names, on this machine only, never a figure; they are gone when one signs out.
- **Nothing is invented.** No false curve, no false number. What is asked for is a row of dots, as long as what will be there.
- **One light on the whole page**: a column of dots goes from left to right over the best place in sight, a chart before a list, a list before anything else. Three that run at three speeds are a machine that is lost. Out of sight it goes to another place, or stands still.
- **What was shown stays shown** while the next answer comes: a new period, a filter, a page seen before.

**When nothing answers the same drawing stands still.** Nothing is laid over it and nothing moves: the dots go down to half, the light goes out, and a header alone says it, in the red. Which header is a matter of how much is lost:

| What did not come | What says it |
| --- | --- |
| Everything on the page, or nothing answers at all | `Vigie does not answer` in the header of the block that has the light, once, and its button asks for all of it. The others only stand still |
| One question | The block it is for, by its own name: `Routes did not load`. It keeps its size, and the others are read |
| The newest figures, when older ones are there | `Live` alone: `No answer` and the time they are from. No figure is hidden, dimmed or covered |
| What somebody pressed | The block it was pressed in |
| Not there, or not for this person | One line: asking again would change nothing |

**Arriving is one short movement, once.** The curve is drawn from left to right behind its lit pixel, bars grow from their base, the steps of a trace from their start, rows appear one after the other from the top, ten at most. A refresh moves the line by one step and changes the figure; nothing plays again.

**Going somewhere is 160 ms to come, and nothing to leave.** What one closes is gone at once. A rail slides in 8 px, and so do the rows of Settings in the sidebar, which come from the other side on the way back; a place that opens pushes the ones under it to where they go; the filled cell of the tabs goes to the tab that is pressed; a dialog grows from 98%. The page itself is simply there: a title that travels from its row to its page would hold the page back while it is drawn twice.

**The bar belongs to the page.** The press says the new name at once. What the page before had put there leaves with it, and what the figures are read in stays in its place, at the right, on every page.

**It must cost nothing.** A size or a place never moves, and a press never waits for an animation. Out of sight, nothing runs. With reduced motion everything is simply there.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| The wait is the drawing of the page, block for block | A grey skeleton says "something". This says what, and where to look | `waiting` on each piece, `usePlan`, `Hole`, `Wire`, `Light` | `page-waits`: 8 px, at 1440 and 375. `kit-only`: every answer has its wait |
| Nothing moves when the answer comes | One was already reading | The same piece draws both | `waits`: not one pixel |
| A press is answered in 100 ms, pushes nothing, and nothing goes and comes back | The eye follows what moves, and loses what it was reading | `useSameRoom`, `useCounts`, `Answer` | `movement.e2e`: every page, with a processor four times slower |
| Under 120 ms no wait, over 2 s it says so, over 10 s it says what does not answer and offers a new try | A flash is worse than a short nothing | `Answer` | `waits`, `kit-answer` |
| One light on a page, and only where it is seen | Two things that move are two places to look, and what nobody sees costs as much | `Light` | `waits`: one, in sight |
| **Settings waits without the light**: dots, and "Still loading" in the bar when it is long. A list waits with as many rows as the last time | Nothing there is watched, and a block pushed down is read twice | `usePlan`, `Things`, `Crumbs` | By eye |
| Nothing that failed is said twice | Five red headers for one server that is down are five things to read | `Answer`, `Live` | `little-to-say.e2e`: all of a page, then each question alone |
| What goes to another place is placed once, then drawn from where it was | A size that changes at each image places the whole page again | `glide` | `movement.e2e`: nothing pushed |
| Arriving once, in 320 ms, with `transform`, `opacity`, `clip-path` | Motion says "here it is". Twice, it says "wait for me" | `useArrival`, `--k-arrive`, `--k-appear`, `--k-ease` | `waits`, `smooth.e2e`: 60 images a second on 100 charts |
| A figure never counts up | A wrong number for 100 ms is a wrong number | `Figures`, `Measure` | By eye |

## 9. Words

One word per thing, the same in the menu, the address, the code, the command line, for agents and in the docs. The list, with what each word replaced, is in `test/unit/words.ts`.

| Rule | Why | Piece | Check |
| --- | --- | --- | --- |
| One word per thing | Process, flow and funnel were one thing with three names, and three pages | `test/unit/words.ts` | `words.test` reads every string |
| Figures, lengths, dates and "one or many" are written one way | "41.3%" and "41 %" on one screen are two sources | `lib/say.ts` | `say.test`. `kit-only`: format, plural |
| An empty place says what would be there, and gives the line to copy | A bare "No data" is the first thing a newcomer sees | `Empty`, `Nothing` | `little-to-say.e2e` |
| **What is empty, or did not come, is one line**: the state in two or three words, one fact that is still true, the way out at the end. Alone on a page it is a block of its own, in a block it is its header | A sentence in the middle of nothing is a hole in the page, and three of them side by side are three holes | `StateBand`, `Empty`, `InTrouble` | `little-to-say.e2e`: at the top of the page, one line, nothing over it |
| What is said is what is missing first: "No site connected", never "No visit yet" when there is no site | Counting the visits of a site that was never connected means nothing | `notConnected` | `little-to-say.e2e` |
| A search that finds nothing says it in the list, and all around it stays | It comes and goes while somebody types | `Unmatched` | `little-to-say.e2e` |
| A list with nothing in its period keeps the height of the page, and has the last rows known under what it says | A strip over a black page looks broken, and the question is then when it last worked | `useBefore`, `before` of `Table` | By eye |
| The page of a thing that did nothing in the period keeps its header, with dashes for figures, says it there with the way to the last time, and its blocks stay | The query is still in the code: what it is, who calls it and what one can do with it depend on no period | `OneThing` | By eye |
| A block with nothing in the period keeps its drawing, still: its lines, its hours, its rows. The end of its header says `No data`. When nothing on the page has any, one line over it says when the last one was, and goes there | An empty chart is still a chart of that period, and six bands that say the same thing are five too many | `AtRest`, `Silent` | By eye |
| A chart of a longer time than what was asked has a white frame around what was asked: `framed` | It shows where the silence is, and what was there before it | `Chart`, `Scatter` | By eye |
| A line of an issue says what broke, then under it where, and at its end when it was last there | "Tasks.run, 0" said none of the three, and every row looked like the next | `IssueLine`, `titleOf` | `issues.test`, `issue-columns.test` |
| Nothing happened in this period: no bars and no 0 | Thirty empty charts with thirty zeros hid the four that count | `IssueLine` | By eye |
| A page is about one thing, and says which. Its neighbours stand beside it, and one of them is lit | 200 runs shown as 200 tries: nobody knew if they were in a run or over all of them | `RoundsBlock`, `roundsOf` | `rounds.test` |
| An error says what failed and offers the next try | "Something went wrong" helps nobody | `Answer`, `Failed`, `shell/failed.tsx` | `little-to-say.e2e` |
| A copy given to somebody has the page as it was, and nothing that leads nowhere | They have no account here | `StillIssue`, `StillTrace`, `StillSheet` | `snapshots.test`: without what is ours |

## 10. What keeps it

A rule that only lives in a document is forgotten. These look at every page or every file. The others named above hold one thing each.

| Check | Refuses |
| --- | --- |
| `test/unit/kit-tokens.test.ts` | A colour, a font, a size, a radius, a space or a thick edge written outside the tokens; a theme's ink outside `kit/reading` |
| `test/unit/kit-only.test.ts` | In a page: a row, a card, a mono name, a focus ring, a list, a title or a scroll built by hand; a figure, a date, an address written by hand; a sentence for a title; a main button that sleeps; an answer without its wait; a piece taken from another area; a name of code printed in a plain tag. `kit-only.json` counts what is left in each file, and only goes down: `bun run kit:count` |
| `test/unit/reading-themes.test.ts`, `kit-names.test.ts` | A colour of the table that changed, a name read with the ink of another kind, or under 4.5 to 1 on a ground it stands on |
| `test/unit/words.test.ts` | A string of a screen, a tool or a page of the docs that says a word we left. An exception has its reason |
| `test/unit/say.test.ts` | A second way to write a figure, a length or a date; an address that no page answers |
| `test/e2e/places.e2e.ts` | A place that complains in the console, slides sideways, cuts a name or leaves a block that did not load, with data and with none |
| `test/e2e/looks.e2e.ts` | On every page, at 1440, 1100, 768 and 375, dark and light: a fifth size, a third face, a hue that means nothing, a faint word, a name broken in two, rows of different heights, two white buttons, code that runs off its block, a word of code in the ink of words, a page that slides sideways |
| `test/e2e/code.e2e.ts` | A word of code in the ink of words, in that of another kind or not in mono: on every address, in every tab, menu, panel and dialog it opens, with the demo and with the hardest data. `PLACES=/logs CODE=/tmp/logs.md` says what is off on one page |
| `test/e2e/movement.e2e.ts` | A page that takes 100 ms to answer a press, pushes something, or shows something that goes and comes back. `PLACES=/web MOVES=/tmp/web.md` writes the times of one place |
| `test/e2e/waits.e2e.ts` | A page that moves by one pixel between waiting and there, a wait shown under 120 ms, an animation of a size or a place, two lights on a page, one that runs where nobody sees it |
| `test/e2e/little-to-say.e2e.ts` | A failure said twice, or not by the block it is of; what is empty said in the middle of the page or over it; a bar that breaks with the longest period |
| `test/e2e/page-waits.e2e.ts` | A page whose wait has not the same blocks at the same places as the page, at 1440 and 375. `PLACES=/issues WAITS=say SHOTS=/tmp/waits` says what is off on one page and keeps both pictures. `page-waits.json` counts what is left, and only goes down |
| `test/e2e/kit-things.e2e.ts` | A piece that no longer answers to the keyboard, a form that is sent twice, a piece that waits at another place than its own |
| `/kit` | It shows each piece with its worst content: the longest name, none, 10,000, waiting, an error, not for this person |

When a screen is corrected by hand twice for the same reason, the fix belongs in a piece, and the reason in a check.

## 11. Before you show it

For what no check sees. Look at your own picture, at full size, at 1440 and at 375:

1. What does one come to know, and is it the first thing one reads?
2. What does each word, figure and button change for the reader? What did you delete?
3. Does the structure follow this task, or is it the layout of the page next door?
4. Read its words aloud. Is there a verb that is not on a button?
5. The worst real case: long names, none, 10,000 of them. Does it hold?
6. Do two places of the screen say two numbers for one thing?
