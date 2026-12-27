import { expect, test } from "bun:test";
import { AUDIT_FORMATS } from "../../server/state/audit-lines.ts";
import { csvOf } from "../../web/src/lib/csv.ts";

test("cells and headers starting like a spreadsheet formula are neutralized, while signed numbers stay numbers", () => {
  const csv = csvOf({
    columns: [{ name: "=header" }, { name: "value" }],
    rows: [
      { "=header": "=CMD|' /C calc'!A0", value: "+1+1" },
      { "=header": "-2+3", value: "@SUM(1,1)" },
      { "=header": "\t=1+1", value: "\r=1+1" },
      { "=header": -5, value: -0.3 },
      { "=header": "-5", value: "+1e3" },
      { "=header": "-0.3", value: "+1.5E-2" },
      { "=header": "plain, \"quoted\"", value: null },
    ],
  });
  const lines = csv.split("\r\n");
  expect(lines[0]).toBe("'=header,value");
  expect(lines[1]).toBe("'=CMD|' /C calc'!A0,'+1+1");
  expect(lines[2]).toBe("'-2+3,\"'@SUM(1,1)\"");
  expect(lines[3]).toBe("'\t=1+1,\"'\r=1+1\"");
  expect(lines[4]).toBe("-5,-0.3");
  expect(lines[5]).toBe("-5,+1e3");
  expect(lines[6]).toBe("-0.3,+1.5E-2");
  expect(lines[7]).toBe('"plain, ""quoted""",');

  const auditLine = AUDIT_FORMATS.csv.line({
    id: 1, at: 0, actor_type: "person", actor_name: "-5", actor_id: "+1e3", on_behalf_of: null, door: "app", action: "=1+1",
    permission: null, project_id: null, environment: null, target_type: null, target_id: "-0.3", target_name: "+1+1",
    changes: null, result: "done", reason: null, ip: null, user_agent: null, request_id: null,
  });
  expect(auditLine).toContain(",-5,+1e3,");
  expect(auditLine).toContain(",'=1+1,");
  expect(auditLine).toContain(",-0.3,'+1+1,");
});
