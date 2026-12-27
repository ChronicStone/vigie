import { expect, spyOn, test } from "bun:test";
import { logProblem, storeProblem } from "../../server/lib/store-problem.ts";

/** Whoever runs a server reads its output, and may not read what people do. */
const printed = (raw: string, sql = "SELECT toFloat64(UserId) FROM logs WHERE UserId = 'ada@shop.example'") => {
  const error = storeProblem(raw, sql, false);
  const said: unknown[] = [];
  const out = spyOn(console, "error").mockImplementation((...args) => void said.push(...args));
  try {
    logProblem(error);
  } finally {
    out.mockRestore();
  }
  // As it is printed by itself, and by whoever prints the error it comes with.
  return `${said.join("\n")}\n${Bun.inspect(error)}`;
};

test("a question that is refused is printed without what was recorded", () => {
  for (const raw of [
    "Code: 6. DB::Exception: Cannot parse string 'Ada Moreau, 4 rue du Port' as Float64: syntax error at position 0. (CANNOT_PARSE_TEXT)",
    "Code: 53. DB::Exception: Cannot convert string Ada Moreau to type Float64. (TYPE_MISMATCH)",
    "Code: 27. DB::Exception: Cannot parse input: expected ',' before: 'Ada\\'s order, Moreau'. (CANNOT_PARSE_INPUT_ASSERTION_FAILED)",
  ]) {
    const text = printed(raw);
    expect(text).not.toMatch(/Ada|Moreau|rue du Port/);
    expect(text).toContain(raw.match(/Code: \d+/)![0]);
    expect(text).toContain(raw.match(/\(([A-Z_]+)\)$/)![1]!);
  }
});

test("what it says of the query or of the machine is still there", () => {
  expect(printed("Code: 47. DB::Exception: Unknown expression identifier `Usr` in scope SELECT Usr FROM logs. Maybe you meant: ['UserId']. (UNKNOWN_IDENTIFIER)")).toContain("Unknown expression identifier `Usr`. Maybe you meant UserId.");
  expect(printed("Code: 241. DB::Exception: Query memory limit exceeded: would use 402 MiB. (MEMORY_LIMIT_EXCEEDED)")).toContain("would use 402 MiB");
  expect(printed("connect ECONNREFUSED 127.0.0.1:8123")).toContain("ECONNREFUSED");
});
