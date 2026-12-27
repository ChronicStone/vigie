import { type z } from "zod";
import { type ProjectPermission } from "../access/permissions.ts";
import { type Actor } from "../api/http.ts";

/** Who asks, about where and when. Rights were checked before this exists. */
export type Call = { actor: Actor; project: string; environment: string; from: number; to: number; now: number; limit: number };

/**
 * An answer with nothing in it. "none": Vigie was listening and counted zero. "not collected": nothing of this kind
 * reached Vigie, so zero would be a guess. Not being allowed is a refusal, never an empty answer.
 */
export type Nothing = { because: "none" | "not collected"; says: string };

export type Result = {
  data: unknown;
  /** Nothing in it was recorded: Vigie wrote it all. */
  ours?: true;
  /** The filters, as they were read. */
  understood?: string;
  /** How many there are besides those sent, when it is known. */
  more?: number;
  /** Only when there is a clear next step. */
  next?: string;
  nothing?: Nothing;
  /** What the reader must know to trust the numbers. */
  notes?: string[];
};

type Shape = z.ZodObject;
/** "Requeue 14 payment tasks", and which ones. */
export type Change = { says: string; items?: string[] };
/** The rights a tool needs: always the same ones, or one for each value of an argument. */
export type Needs = readonly ProjectPermission[] | { argument: string; otherwise: string; of: Readonly<Record<string, ProjectPermission>> };
export type Tool = {
  name: string;
  about: string;
  /** Held somewhere, the tool is offered. Where exactly is checked on each call. */
  needs: Needs;
  changes: boolean;
  /** What will change, as the person who has to agree reads it. Without it nobody is asked: the tool writes nothing but Vigie's own notes. */
  change?(args: never, call: Call): Change | Promise<Change>;
  /** How many rows it sends when nobody says. */
  rows: number;
  input: Shape;
  run(args: never, call: Call): Result | Promise<Result>;
  /** For a tool that runs another one: which, with what. The other one's rights are those that count. */
  inner?(given: unknown): { tool: Tool; given: unknown };
};

export const tool = <S extends Shape>(spec: { name: string; about: string; needs?: ProjectPermission | Needs; changes?: true; change?(args: z.output<S>, call: Call): Change | Promise<Change>; rows?: number; input: S; run(args: z.output<S>, call: Call): Result | Promise<Result> }): Tool => ({
  ...spec,
  needs: typeof spec.needs === "object" ? spec.needs : [spec.needs ?? "telemetry:read"],
  changes: spec.changes ?? Boolean(spec.change),
  rows: spec.rows ?? 20,
});

/** Each set of rights is one way to use the tool. */
export const waysToUse = ({ needs }: Tool): (readonly ProjectPermission[])[] => ("of" in needs ? Object.values(needs.of).map((permission) => [permission]) : [needs]);
export const rightsFor = ({ needs }: Tool, args: Record<string, unknown>): readonly ProjectPermission[] => {
  if (!("of" in needs)) return needs;
  const value = String(args[needs.argument] ?? needs.otherwise);
  return [needs.of[Object.hasOwn(needs.of, value) ? value : needs.otherwise]!];
};
