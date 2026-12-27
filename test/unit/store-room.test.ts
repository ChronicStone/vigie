import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { roomFor, within } from "../../server/lib/store-room.ts";

const limitIn = (file: string) => Number(/<max_server_memory_usage>(\d+)/.exec(readFileSync(join(import.meta.dir, "../../deploy/clickhouse", file), "utf8"))![1]);

test("the profiles of deploy/ are read as what they are", () => {
  expect(roomFor(limitIn("vigie.xml")).tight).toBe(false);
  expect(roomFor(limitIn("small.xml")).tight).toBe(true);
});

test.each([limitIn("small.xml"), limitIn("vigie.xml"), 4_000_000_000])("one question never takes the whole of %d bytes", (limit) => {
  const { most } = roomFor(limit);
  expect(Number(most.max_memory_usage)).toBeLessThan(limit * 0.6);
  // It has to go on from the disk before it is stopped.
  expect(Number(most.max_bytes_before_external_group_by)).toBeLessThan(Number(most.max_memory_usage));
});

test("a question keeps what it asked for when that is less", () => {
  const small = roomFor(limitIn("small.xml"));
  expect(within(small, { max_threads: "3", max_block_size: 1024, max_memory_usage: 300_000_000 })).toMatchObject({ max_threads: 1, max_block_size: 1024, max_memory_usage: small.most.max_memory_usage });
  // A store that says no limit is a large one, or somebody else's.
  expect(within(roomFor(0), { max_memory_usage: 300_000_000 }).max_memory_usage).toBe(300_000_000);
});
