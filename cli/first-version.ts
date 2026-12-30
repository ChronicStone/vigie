import { readFileSync } from "node:fs";

const FIRST = /\bdefine(Alert|Monitor|Dashboard|Catalog|Redactor|StatusPage|Renderer|Page|Process|Tool|View|Channel|Enricher|HealthRule|Identity|Slo|Rule|LogRenderer|ErrorRenderer)\(\s*\{/;
/** Two of these names are those of today too, which are given a name first: `defineAlert("late", {…})`. Whether these are definitions of the first version of Vigie. */
export const usesFirstVersion = (files: readonly string[]) => files.some((file) => FIRST.test(readFileSync(file, "utf8")));
