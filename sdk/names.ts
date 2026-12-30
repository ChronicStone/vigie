/**
 * What an app says of itself in its types, for what it writes after: `declare module "@vigiejs/sdk" { interface LogFields extends AppLog {} }`.
 * A package that gives the whole of this one with `export *` can be named in its place, so an app names the one that it installed.
 */
declare global {
  /** @deprecated `declare module "@vigiejs/sdk"` has the same names. This one is read until 3.0, and `vigie upgrade` writes the other. */
  namespace Vigie {
    interface Jobs {}
    interface Routes {}
    interface Pages {}
    interface Clicks {}
    interface Here {}
  }
}

/** The fields of your logs, as you type them, whatever writes them: `interface LogFields extends AppLog {}`. It wins over what was seen. */
export interface LogFields {}
/** The fields of your logs, as Vigie saw them. `vigie types` writes it. */
export interface SeenLogFields {}
/** Your jobs by name, with what each is given: `{ "invoice.send": { invoiceId: string } }`. */
export interface Jobs extends Vigie.Jobs {}
/** Your routes by name, with their params. The Adonis adapter fills it from your own routes. */
export interface Routes extends Vigie.Routes {}
/** The pages of your app with their params: `{ "/orders/:id": { id: string } }`. */
export interface Pages extends Vigie.Pages {}
/** Your buttons and links. Only to complete what you type: any other name may be given. */
export interface Clicks extends Vigie.Clicks {}
/** `/// <reference types="@vigiejs/sdk/client" />` adds `client: true`: the code around it runs in a page. */
export interface Here extends Vigie.Here {}
