import * as say from "./define.ts";

export { context, events } from "./events.ts";
export { drain } from "./log.ts";
export { call, carrier, run } from "./run.ts";
export { start } from "./start.ts";
export { test } from "./test.ts";

// What is described once is a `define…` of its own since 2.4. These are the names of before, until 3.0.
/** @deprecated `defineAction` */
export const action = say.defineAction;
/** @deprecated `defineAlert` */
export const alert = say.defineAlert;
/** @deprecated `component` */
export const component = say.component;
/** @deprecated `defineEntity` */
export const entity = say.defineEntity;
/** @deprecated `defineError` */
export const error = say.defineError;
/** @deprecated `defineEvent` */
export const event = say.defineEvent;
/** @deprecated `defineFlow` */
export const flow = say.defineFlow;
/** @deprecated `defineJob` */
export const job = say.defineJob;
/** @deprecated `link` */
export const link = say.link;
/** @deprecated `defineProject` */
export const project = say.defineProject;
/** @deprecated `defineRoute` */
export const route = say.defineRoute;
/** @deprecated `defineScreen` */
export const screen = say.defineScreen;
