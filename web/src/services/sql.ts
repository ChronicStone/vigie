import { shortInsert } from "../../../server/lib/said-calls.ts";

/** A statement as people write it: quotes only where they matter, keywords in small letters. Copying it always gives the original. */
const KEYWORDS = /\b(select|distinct|from|where|and|or|not|in|any|all|is|null|as|on|join|left|right|inner|outer|full|cross|lateral|group|order|by|having|limit|offset|insert|into|values|update|set|delete|returning|with|recursive|union|except|intersect|for|share|skip|locked|nowait|conflict|do|nothing|exists|between|like|ilike|case|when|then|else|end|asc|desc|nulls|first|last|over|partition|filter|using|true|false)\b/gi;
export const tidySql = (statement: string) =>
  statement
    .trim()
    .split(/('(?:''|[^'])*')/)
    .map((part, index) => (index % 2 ? part : part.replace(/(["`])([a-z_][a-z0-9_]*)\1/g, "$2").replace(KEYWORDS, (word) => word.toLowerCase())))
    .join("");

/** On one line of a list: what it reads and how it finds it. Its columns say little, and push the rest out of sight. */
export const shortSql = (statement: string) => shortInsert(tidySql(statement).replace(/\s+/g, " ").replace(/^(select) .*? (?=from )/, "$1 "));

/** "SELECT price": its verb and its table, for a title. */
export const verbOf = (statement: string) => /^\s*(\w+)/.exec(statement)?.[1]?.toUpperCase() ?? "Query";
export const titleOfStatement = ({ statement, table }: { statement: string; table: string }) => `${verbOf(statement)} ${table}`.trim();
