import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";

import { buildXlsx, columnName, crc32, isXlsx, readXlsxRows } from "./xlsx.ts";

test("column names roll over like Excel", () => {
  assert.equal(columnName(0), "A");
  assert.equal(columnName(25), "Z");
  assert.equal(columnName(26), "AA");
  assert.equal(columnName(701), "ZZ");
});

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("buildXlsx writes a zip with the workbook parts", () => {
  const file = buildXlsx("Timesheet", [["Date", "Status"], ["2026-11-01", "Present"], ["Days", 1]]);
  const text = new TextDecoder("latin1").decode(file);
  assert.equal(file[0], 0x50); // "PK"
  assert.equal(file[1], 0x4b);
  assert.ok(text.includes("[Content_Types].xml"));
  assert.ok(text.includes("xl/worksheets/sheet1.xml"));
  assert.ok(text.includes("<v>1</v>"));
  assert.ok(text.includes("Present"));
});


test("buildXlsx output reads back through readXlsxRows", () => {
  const rows = [
    ["email", "communication", "ai interview"],
    ["a&b@example.com", 8, 6.5],
  ];
  const file = buildXlsx("ratings", rows);
  assert.ok(isXlsx(file));
  assert.deepEqual(readXlsxRows(file), [
    ["email", "communication", "ai interview"],
    ["a&b@example.com", "8", "6.5"],
  ]);
});

test("reads shared strings, sparse cells and deflated entries like Excel writes them", () => {
  // Hand-built workbook: shared strings, a gap at column B, deflate method.
  const files: Record<string, string> = {
    "xl/workbook.xml":
      '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId7"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId7" Target="worksheets/data.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>email</t></si><si><r><t>x@</t></r><r><t>y.in</t></r></si></sst>",
    "xl/worksheets/data.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>coding</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>7</v></c></row><row r="3"></row></sheetData></worksheet>',
  };
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const file = Buffer.concat([...parts, cd, end]);

  assert.deepEqual(readXlsxRows(file), [
    ["email", "", "coding"],
    ["x@y.in", "", "7"],
  ]);
});

test("rejects something that is not a zip", () => {
  assert.equal(isXlsx(Buffer.from("email,coding\n")), false);
  assert.throws(() => readXlsxRows(Buffer.from("PK\x03\x04 nope")));
});

test("a workbook has one worksheet per sheet, in order, and a one-sheet workbook is exactly buildXlsx", async () => {
  const { buildXlsx, buildXlsxWorkbook, readXlsxRows } = await import("./xlsx.ts");
  const hires = [["Intern", "Billed"], ["Asha", 12.5]];
  const money = [["Date", "Amount"], ["2026-03-01", 99]];
  const book = buildXlsxWorkbook([{ name: "Hired interns", rows: hires, moneyCols: [1] }, { name: "Receivables: all/any", rows: money }]);
  const text = Buffer.from(book).toString("latin1");
  assert.ok(text.indexOf('name="Hired interns" sheetId="1"') < text.indexOf('sheetId="2"'));
  assert.ok(text.includes('name="Receivables  all any"')); // Excel's forbidden characters are blanked
  assert.ok(text.includes("xl/worksheets/sheet1.xml") && text.includes("xl/worksheets/sheet2.xml") && !text.includes("sheet3.xml"));
  assert.deepEqual(readXlsxRows(book), [["Intern", "Billed"], ["Asha", "12.5"]]); // the first sheet reads back
  assert.deepEqual(buildXlsxWorkbook([{ name: "Interns", rows: hires, moneyCols: [1] }]), buildXlsx("Interns", hires, [1]));
});
