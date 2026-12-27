import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.skipIf(!process.env.CLICKHOUSE_URL)("Runtime reads CPU gauge ratios and percentages on the same scale", async () => {
  const script = `
    import assert from 'node:assert/strict';
    import { runtime } from './server/api/backend.ts';
    import { exec } from './server/lib/clickhouse.ts';
    import { HERE } from './server/ingest/origin.ts';
    import { accept, flushAll } from './server/ingest/pipeline.ts';
    import { migrate } from './server/schema.ts';

    const now = Math.floor(Date.now() / 10_000) * 10_000;
    const scope = { env: 'DEV', from: now - 60_000, to: now };
    const samples = [
      { unit: '1', points: [0.1, 0.025], at: now - 1_000 },
      { unit: '%', points: [12.5], at: now - 11_000 },
    ];

    try {
      await migrate();
      accept('metrics', { resourceMetrics: [{
        resource: { attributes: [{ key: 'service.instance.id', value: { stringValue: 'cpu-test' } }] },
        scopeMetrics: [{ metrics: samples.map(({ unit, points, at }) => ({
          name: 'process.cpu.utilization', unit,
          gauge: { dataPoints: points.map((asDouble) => ({ timeUnixNano: String(at) + '000000', asDouble })) },
        })) }],
      }] }, { ...HERE, environment: scope.env });
      await flushAll();

      const { series } = await runtime({ ...scope, instance: 'cpu-test' });
      assert.deepEqual(series.map(({ v }) => v), [12.5, 12.5]);
    } finally {
      await exec('DROP DATABASE IF EXISTS ' + process.env.CLICKHOUSE_DATABASE + ' SYNC', { withDatabase: false });
    }
  `;
  const dataDir = mkdtempSync(join(tmpdir(), "vigie-runtime-"));
  try {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
      env: { ...process.env, CLICKHOUSE_DATABASE: `vigie_runtime_it_${process.pid}`, VIGIE_DATA_DIR: dataDir },
      stderr: "inherit",
    });
    expect(await child.exited).toBe(0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
