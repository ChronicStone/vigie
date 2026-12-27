/** How anything is said to people: in a picker, above a block, in a legend, in an alert, in an answer to an agent. All optional: the name does it. */

/** The drawings of Vigie. `web/src/kit/pixel.tsx` draws each of them: `test/types` does not compile otherwise. */
export type Icon = "service" | "worker" | "release" | "queue" | "run" | "database" | "cache" | "module" | "class" | "browser" | "provider" | "person" | "clock" | "alert" | "message" | "file" | "issue" | "home" | "bell" | "logs" | "traces" | "chart" | "boards" | "steps" | "settings" | "key" | "agent" | "lock" | "mail" | "find" | "country" | "device";
/** Which way is better. It decides when a change may be red. Left out, neither: Vigie never judges what you did not say. */
export type Good = "up" | "down";
export type Words = {
  /** What people call it: "Orders paid". Its name otherwise: `checkout.paid` is "Checkout paid". */
  label?: string;
  icon?: Icon;
  /** One line: what is counted, and when. Otherwise the comment above it, the one your editor shows. */
  description?: string;
  /** Which way is better. Left out, Vigie never shows it in red. */
  good?: Good;
};
/** Of the whole, not of one of its fields. */
export type Kept = Words & {
  /** Who looks after it. */
  owner?: string;
  /** Where it is in the pickers. The name of its events otherwise. */
  group?: string;
};
export type ValueWords = Omit<Words, "icon">;

/** What a field holds. `money`, `bytes` and `count` add up, `ms` and `measure` have an average, `percent` never a sum. */
export type Kind = "text" | "choice" | "flag" | "money" | "ms" | "bytes" | "percent" | "count" | "measure";
