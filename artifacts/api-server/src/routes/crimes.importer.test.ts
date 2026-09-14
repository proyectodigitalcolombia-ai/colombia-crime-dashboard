import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  acquireDatabaseRefreshLock,
  downloadExcelToTemp,
  parseRegistroFileStreaming,
  readZipEntry,
  replaceRowsForYear,
  streamZipRows,
} from "./crimes";

const execFileAsync = promisify(execFile);
const crimeTypes = [
  ["HOMICIDIO (0101)", "homicidios"],
  ["HOMICIDIO EN ACCIDENTE DE TRANSITO (10321)", "homicidios_transito"],
  ["LESIONES PERSONALES (02011)", "lesiones_personales"],
  ["LESIONES CULPOSAS EN ACCIDENTE (02019)", "lesiones_transito"],
  ["VIOLENCIA INTRAFAMILIAR (02089)", "violencia_intrafamiliar"],
  ["DELITOS SEXUALES (0301)", "delitos_sexuales"],
  ["EXTORSION (02051)", "extorsion"],
  ["AMENAZAS (02012)", "amenazas"],
  ["HURTO A RESIDENCIA (05024)", "hurtos"],
  ["HURTO A PERSONAS (05022)", "hurtos_personas"],
  ["HURTO A AUTOMOTORES (050211)", "hurtos_automotores"],
  ["HURTO A MOTOCICLETAS (050212)", "hurtos_motocicletas"],
  ["HURTO A COMERCIO (05023)", "hurtos_comercio"],
  ["PIRATERIA TERRESTRE (05040)", "pirateria_terrestre"],
  ["SECUESTRO (020222)", "secuestros"],
  ["TERRORISMO (0906)", "terrorismo"],
] as const;

function cell(column: string, row: number, value: string, selfClosing = false): string {
  return selfClosing
    ? `<c r="${column}${row}" t="inlineStr"/>`
    : `<c r="${column}${row}" t="inlineStr"><is><t>${value}</t></is></c>`;
}

function sharedCell(column: string, row: number, index: number): string {
  return `<c r="${column}${row}" t="s"><v>${index}</v></c>`;
}
async function createXlsx(
  worksheet: string,
  sharedStrings = "<sst/>",
  entries: {
    sharedStrings?: boolean;
    sheet?: boolean;
    sheetEntry?: string;
    relationshipTarget?: string;
    attributeQuote?: "'" | '"';
    prefixedMetadata?: boolean;
  } = {},
): Promise<{ directory: string; file: string }> {
  const directory = await mkdtemp(join(tmpdir(), "crime-xlsx-"));
  await mkdir(join(directory, "xl", "worksheets"), { recursive: true });
  await mkdir(join(directory, "xl", "_rels"), { recursive: true });
  const sheetEntry = entries.sheetEntry ?? "xl/worksheets/sheet1.xml";
  const relationshipTarget =
    entries.relationshipTarget ?? sheetEntry.replace(/^xl\//, "");
  const quote = entries.attributeQuote ?? '"';
  const sheetTag = entries.prefixedMetadata ? "x:sheet" : "sheet";
  const relationshipTag = entries.prefixedMetadata
    ? "pr:Relationship"
    : "Relationship";
  await writeFile(
    join(directory, "xl", "workbook.xml"),
    `<workbook xmlns:r=${quote}http://schemas.openxmlformats.org/officeDocument/2006/relationships${quote} xmlns:x=${quote}http://schemas.openxmlformats.org/spreadsheetml/2006/main${quote}><sheets><${sheetTag} name=${quote}Registro${quote} sheetId=${quote}1${quote} r:id=${quote}rId1${quote}/></sheets></workbook>`,
  );
  await writeFile(
    join(directory, "xl", "_rels", "workbook.xml.rels"),
    `<Relationships xmlns:pr=${quote}http://schemas.openxmlformats.org/package/2006/relationships${quote}><${relationshipTag} Id=${quote}rId1${quote} Type=${quote}http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet${quote} Target=${quote}${relationshipTarget}${quote}/></Relationships>`,
  );
  if (entries.sharedStrings !== false) {
    await writeFile(join(directory, "xl", "sharedStrings.xml"), sharedStrings);
  }
  if (entries.sheet !== false) {
    await writeFile(join(directory, sheetEntry), worksheet);
  }
  const file = join(directory, "fixture.xlsx");
  await execFileAsync("zip", ["-q", "-r", file, "xl"], { cwd: directory });
  return { directory, file };
}

async function createLargeValidXlsx(rowCount: number): Promise<{ directory: string; file: string }> {
  const directory = await mkdtemp(join(tmpdir(), "crime-xlsx-volume-"));
  const worksheetDirectory = join(directory, "xl", "worksheets");
  await mkdir(worksheetDirectory, { recursive: true });
  await mkdir(join(directory, "xl", "_rels"), { recursive: true });
  await writeFile(join(directory, "xl", "sharedStrings.xml"), "<sst/>");
  await writeFile(
    join(directory, "xl", "workbook.xml"),
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Registro" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  await writeFile(
    join(directory, "xl", "_rels", "workbook.xml.rels"),
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  );

  const worksheetPath = join(worksheetDirectory, "sheet1.xml");
  const worksheet = await open(worksheetPath, "w");
  try {
    await worksheet.write("<worksheet><sheetData>");
    await worksheet.write(
      `<row r="1">${cell("A", 1, "DEPARTAMENTO")}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
    );
    const batch: string[] = [];
    for (let index = 0; index < rowCount; index++) {
      const rowNumber = index + 2;
      const [crimeLabel] = crimeTypes[index % crimeTypes.length];
      const month = (index % 7) + 1;
      batch.push(
        `<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, crimeLabel)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`,
      );
      if (batch.length === 1_000) {
        await worksheet.write(batch.join(""));
        batch.length = 0;
      }
    }
    if (batch.length > 0) await worksheet.write(batch.join(""));
    await worksheet.write("</sheetData></worksheet>");
  } finally {
    await worksheet.close();
  }

  const file = join(directory, "fixture.xlsx");
  await execFileAsync("zip", ["-q", "-r", file, "xl"], { cwd: directory });
  return { directory, file };
}

async function createLargeSharedStringsXlsx(rowCount: number): Promise<{ directory: string; file: string }> {
  const directory = await mkdtemp(join(tmpdir(), "crime-xlsx-shared-strings-"));
  const worksheetDirectory = join(directory, "xl", "worksheets");
  await mkdir(worksheetDirectory, { recursive: true });
  await mkdir(join(directory, "xl", "_rels"), { recursive: true });
  await writeFile(
    join(directory, "xl", "workbook.xml"),
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Registro" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  await writeFile(
    join(directory, "xl", "_rels", "workbook.xml.rels"),
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  );

  const fixedStrings = [
    "DEPARTAMENTO",
    "DELITOS",
    "MES",
    "CANTIDAD",
    "ANTIOQUIA",
    ...crimeTypes.map(([label]) => label),
  ];
  const sharedStringsPath = join(directory, "xl", "sharedStrings.xml");
  const sharedStrings = await open(sharedStringsPath, "w");
  try {
    await sharedStrings.write(`<sst count="${fixedStrings.length + rowCount}" uniqueCount="${fixedStrings.length + rowCount}">`);
    await sharedStrings.write(fixedStrings.map((value) => `<si><t>${value}</t></si>`).join(""));
    const batch: string[] = [];
    for (let index = 0; index < rowCount; index++) {
      batch.push(`<si><t>texto-compartido-${String(index).padStart(6, "0")}-${"x".repeat(64)}</t></si>`);
      if (batch.length === 1_000) {
        await sharedStrings.write(batch.join(""));
        batch.length = 0;
      }
    }
    if (batch.length > 0) await sharedStrings.write(batch.join(""));
    await sharedStrings.write("</sst>");
  } finally {
    await sharedStrings.close();
  }

  const worksheetPath = join(worksheetDirectory, "sheet1.xml");
  const worksheet = await open(worksheetPath, "w");
  try {
    await worksheet.write("<worksheet><sheetData>");
    await worksheet.write(
      `<row r="1">${sharedCell("A", 1, 0)}${sharedCell("B", 1, 1)}${sharedCell("C", 1, 2)}${sharedCell("D", 1, 3)}</row>`,
    );
    const batch: string[] = [];
    for (let index = 0; index < rowCount; index++) {
      const rowNumber = index + 2;
      const crimeIndex = 5 + (index % crimeTypes.length);
      const fillerIndex = fixedStrings.length + index;
      batch.push(
        `<row r="${rowNumber}">${sharedCell("A", rowNumber, 4)}${sharedCell("B", rowNumber, crimeIndex)}${cell("C", rowNumber, String((index % 7) + 1))}${cell("D", rowNumber, "1")}${sharedCell("E", rowNumber, fillerIndex)}</row>`,
      );
      if (batch.length === 1_000) {
        await worksheet.write(batch.join(""));
        batch.length = 0;
      }
    }
    if (batch.length > 0) await worksheet.write(batch.join(""));
    await worksheet.write("</sheetData></worksheet>");
  } finally {
    await worksheet.close();
  }

  const file = join(directory, "fixture.xlsx");
  await execFileAsync("zip", ["-q", "-r", file, "xl"], { cwd: directory });
  return { directory, file };
}

test("lee filas normales y autocerradas y valida las 112 series requeridas", async () => {
  const rows = [
    `<row r="1">${cell("A", 1, "DEPARTAMENTO")}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}${cell("E", 1, "", true)}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}${cell("E", rowNumber, "", true)}</row>`);
      rowNumber++;
    }
  }
  rows.push(`<row r="${rowNumber}"/>`);
  const fixture = await createXlsx(`<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`);
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    const national = parsed.rows.filter((row) => row.department === "NACIONAL");
    for (let month = 1; month <= 7; month++) {
      for (const [, id] of crimeTypes) {
        assert.ok(national.some((row) => row.month === month && row.crimeTypeId === id), `${month}/${id}`);
      }
    }
    assert.equal(parsed.sourceRows, 113);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("localiza una hoja renombrada con etiquetas XML prefijadas", async () => {
  const rows = [
    `<row r="1">${cell("A", 1, "DEPARTAMENTO")}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    "<sst/>",
    {
      sheetEntry: "xl/worksheets/hoja-renombrada.xml",
      relationshipTarget: "worksheets/hoja-renombrada.xml",
      prefixedMetadata: true,
    },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("acepta referencias, tipos y relaciones XML con comillas simples", async () => {
  const rows = [
    "<row r='1'><c r='A1' t='inlineStr'><is><t>DEPARTAMENTO</t></is></c><c r='B1' t='s'><v>0</v></c><c r='C1' t='inlineStr'><is><t>MES</t></is></c><c r='D1' t='inlineStr'><is><t>CANTIDAD</t></is></c></row>",
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(
        `<row r='${rowNumber}'><c r='A${rowNumber}' t='inlineStr'><is><t>ANTIOQUIA</t></is></c><c r='B${rowNumber}' t='inlineStr'><is><t>${label}</t></is></c><c r='C${rowNumber}' t='inlineStr'><is><t>${month}</t></is></c><c r='D${rowNumber}' t='inlineStr'><is><t>1</t></is></c></row>`,
      );
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    "<sst><si><t>DELITOS</t></si></sst>",
    { attributeQuote: "'" },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("procesa un XLSX grande sin retener la hoja completa en memoria", async () => {
  const sourceRowCount = 100_000;
  const memoryBudget = 64 * 1024 * 1024;
  const fixture = await createLargeValidXlsx(sourceRowCount);
  try {
    assert.ok(global.gc, "La prueba de memoria requiere Node con --expose-gc");
    global.gc();
    const baseline = process.memoryUsage().heapUsed;
    let peak = baseline;
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }, 2);
    try {
      const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
      peak = Math.max(peak, process.memoryUsage().heapUsed);
      assert.equal(parsed.sourceRows, sourceRowCount);
    } finally {
      clearInterval(sampler);
    }
    const increase = peak - baseline;
    assert.ok(
      increase <= memoryBudget,
      `El importador aumentó el heap ${Math.ceil(increase / 1024 / 1024)} MiB; presupuesto: ${memoryBudget / 1024 / 1024} MiB`,
    );
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("procesa una tabla sharedStrings grande dentro del presupuesto de memoria", async () => {
  const sourceRowCount = 60_000;
  const memoryBudget = 96 * 1024 * 1024;
  const fixture = await createLargeSharedStringsXlsx(sourceRowCount);
  try {
    assert.ok(global.gc, "La prueba de memoria requiere Node con --expose-gc");
    global.gc();
    const baseline = process.memoryUsage().heapUsed;
    let peak = baseline;
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }, 2);
    try {
      const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
      peak = Math.max(peak, process.memoryUsage().heapUsed);
      assert.equal(parsed.sourceRows, sourceRowCount);
    } finally {
      clearInterval(sampler);
    }
    const increase = peak - baseline;
    assert.ok(
      increase <= memoryBudget,
      `La tabla sharedStrings aumentó el heap ${Math.ceil(increase / 1024 / 1024)} MiB; presupuesto: ${memoryBudget / 1024 / 1024} MiB`,
    );
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("rechaza una fila, una entrada y una hoja que exceden sus límites", async () => {
  const fixture = await createXlsx(`<worksheet><sheetData><row>${"x".repeat(200)}</row></sheetData></worksheet>`, `<sst>${"x".repeat(200)}</sst>`);
  const truncated = await createXlsx(`<worksheet><sheetData><row>${"x".repeat(200)}`);
  try {
    await assert.rejects(readZipEntry(fixture.file, "xl/sharedStrings.xml", 32), /límite seguro/);
    await assert.rejects(streamZipRows(truncated.file, "xl/worksheets/sheet1.xml", [], () => {}, { pendingRowBytes: 32 }), /fila del Excel/);
    await assert.rejects(streamZipRows(fixture.file, "xl/worksheets/sheet1.xml", [], () => {}, { worksheetBytes: 32 }), /hoja del Excel/);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
    await rm(truncated.directory, { recursive: true, force: true });
  }
});

test("rechaza descargas declaradas o transmitidas por encima del límite", async () => {
  const declared = () => Promise.resolve(new Response("x", { headers: { "content-length": "100" } }));
  await assert.rejects(downloadExcelToTemp("https://example.test/a.xlsx", { maxBytes: 10, fetchImpl: declared as typeof fetch }), /límite seguro/);
  const streamed = () => Promise.resolve(new Response("x".repeat(100)));
  await assert.rejects(downloadExcelToTemp("https://example.test/a.xlsx", { maxBytes: 10, fetchImpl: streamed as typeof fetch }), /límite seguro/);
});

test("rechaza ZIP dañados y conserva los datos vigentes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "crime-corrupt-xlsx-"));
  const file = join(directory, "corrupt.xlsx");
  const original = [{ year: 2026, marker: "vigente" }];
  let stored = [...original];
  const attemptPublish = async (file: string) => {
    const parsed = await parseRegistroFileStreaming(file, 2026);
    stored = parsed.rows;
  };
  await writeFile(file, "esto no es un archivo ZIP");
  try {
    await assert.rejects(attemptPublish(), /ZIP dañado o ilegible/);
    assert.deepEqual(stored, original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("acepta textos inline sin sharedStrings.xml", async () => {
  const rows = [
    `<row r="1">${cell("A", 1, "DEPARTAMENTO")}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    "<sst/>",
    { sharedStrings: false },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("concatena en orden los fragmentos de texto enriquecido inline", async () => {
  const richTextHeader = '<c r="A1" t="inlineStr"><is><r><t>DEPARTA</t></r><r><rPr><b/></rPr><t>MENTO</t></r></is></c>';
  const rows = [
    `<row r="1">${richTextHeader}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    "<sst/>",
    { sharedStrings: false },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("ignora anotaciones fonéticas en texto enriquecido inline", async () => {
  const richTextHeader = '<c r="A1" t="inlineStr"><is><r><t>DEPARTA</t></r><rPh sb="0" eb="7"><t>duplicado</t></rPh><r><t>MENTO</t></r></is></c>';
  const rows = [
    `<row r="1">${richTextHeader}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    "<sst/>",
    { sharedStrings: false },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("ignora anotaciones fonéticas en cadenas compartidas", async () => {
  const rows = [
    `<row r="1">${sharedCell("A", 1, 0)}${cell("B", 1, "DELITOS")}${cell("C", 1, "MES")}${cell("D", 1, "CANTIDAD")}</row>`,
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`,
    '<sst><si><r><t>DEPARTA</t></r><rPh sb="0" eb="7"><t>duplicado</t></rPh><r><t>MENTO</t></r></si></sst>',
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("acepta celdas inline con etiquetas SpreadsheetML prefijadas", async () => {
  const prefixedHeader = [
    '<x:c r="A1" t="inlineStr"><x:is><x:r><x:t>DEPARTA</x:t></x:r><x:rPh sb="0" eb="7"><x:t>duplicado</x:t></x:rPh><x:r><x:t>MENTO</x:t></x:r></x:is></x:c>',
    '<x:c r="B1" t="inlineStr"><x:is><x:t>DELITOS</x:t></x:is></x:c>',
    '<x:c r="C1" t="inlineStr"><x:is><x:t>MES</x:t></x:is></x:c>',
    '<x:c r="D1" t="inlineStr"><x:is><x:t>CANTIDAD</x:t></x:is></x:c>',
  ].join("");
  const rows = [`<x:row r="1">${prefixedHeader}</x:row>`];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<x:row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</x:row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${rows.join("")}</x:sheetData></x:worksheet>`,
    "<sst/>",
    { sharedStrings: false },
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("acepta cadenas compartidas con etiquetas SpreadsheetML prefijadas", async () => {
  const rows = [
    '<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>DELITOS</x:t></x:is></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>MES</x:t></x:is></x:c><x:c r="D1" t="inlineStr"><x:is><x:t>CANTIDAD</x:t></x:is></x:c></x:row>',
  ];
  let rowNumber = 2;
  for (let month = 1; month <= 7; month++) {
    for (const [label] of crimeTypes) {
      rows.push(`<x:row r="${rowNumber}">${cell("A", rowNumber, "ANTIOQUIA")}${cell("B", rowNumber, label)}${cell("C", rowNumber, String(month))}${cell("D", rowNumber, "1")}</x:row>`);
      rowNumber++;
    }
  }
  const fixture = await createXlsx(
    `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${rows.join("")}</x:sheetData></x:worksheet>`,
    '<x:sst xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:si><x:r><x:t>DEPARTA</x:t></x:r><x:rPh sb="0" eb="7"><x:t>duplicado</x:t></x:rPh><x:r><x:t>MENTO</x:t></x:r></x:si></x:sst>',
  );
  try {
    const parsed = await parseRegistroFileStreaming(fixture.file, 2026);
    assert.equal(parsed.sourceRows, 112);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("mantiene errores claros para referencias de texto compartido inválidas", async () => {
  const invalidIndex = await createXlsx(
    '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c></row></sheetData></worksheet>',
    "<sst><si><t>DEPARTAMENTO</t></si></sst>",
  );
  const missingTable = await createXlsx(
    '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>',
    "<sst/>",
    { sharedStrings: false },
  );
  try {
    await assert.rejects(
      parseRegistroFileStreaming(invalidIndex.file, 2026),
      /referencia el texto compartido 1, pero no existe/,
    );
    await assert.rejects(
      parseRegistroFileStreaming(missingTable.file, 2026),
      /referencia el texto compartido 0, pero no existe/,
    );
  } finally {
    await rm(invalidIndex.directory, { recursive: true, force: true });
    await rm(missingTable.directory, { recursive: true, force: true });
  }
});

test("rechaza XLSX sin la hoja obligatoria y conserva los datos vigentes", async () => {
  const worksheet = "<worksheet><sheetData/></worksheet>";
  const withoutSheet = await createXlsx(worksheet, "<sst/>", { sheet: false });
  const original = [{ year: 2026, marker: "vigente" }];
  let stored = [...original];
  const attemptPublish = async (file: string) => {
    const parsed = await parseRegistroFileStreaming(file, 2026);
    stored = parsed.rows;
  };
  try {
    await assert.rejects(
      attemptPublish(withoutSheet.file),
      /declara la hoja xl\/worksheets\/sheet1\.xml, pero esa entrada no existe/,
    );
    assert.deepEqual(stored, original);
  } finally {
    await rm(withoutSheet.directory, { recursive: true, force: true });
  }
});

test("diferencia una relación de hoja rota de un ZIP ilegible", async () => {
  const fixture = await createXlsx(
    "<worksheet><sheetData/></worksheet>",
    "<sst/>",
    {
      sheet: false,
      relationshipTarget: "worksheets/hoja-renombrada.xml",
    },
  );
  try {
    await assert.rejects(
      parseRegistroFileStreaming(fixture.file, 2026),
      /declara la hoja xl\/worksheets\/hoja-renombrada\.xml, pero esa entrada no existe/,
    );
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("una inserción incompleta revierte la eliminación anterior", async () => {
  const original = [{ year: 2026, marker: "vigente" }];
  let stored = [...original];
  const database = {
    async transaction(callback: (tx: any) => Promise<void>) {
      const snapshot = [...stored];
      const tx = {
        delete: () => ({ where: async () => { stored = []; } }),
        insert: () => ({ values: async () => { throw new Error("falló inserción"); } }),
      };
      try {
        await callback(tx);
      } catch (error) {
        stored = snapshot;
        throw error;
      }
    },
  };
  await assert.rejects(replaceRowsForYear(2026, [{
    year: 2026, month: 1, crimeTypeId: "homicidios", crimeTypeName: "Homicidios", department: "NACIONAL", count: 1,
  }], database as any), /falló inserción/);
  assert.deepEqual(stored, original);
});

test("dos intentos concurrentes no adquieren el bloqueo distribuido", async () => {
  let locked = false;
  const releases: string[] = [];
  const connectionPool = {
    async connect() {
      return {
        async query(statement: string) {
          if (statement.includes("pg_try_advisory_lock")) {
            if (locked) return { rows: [{ acquired: false }] };
            locked = true;
            return { rows: [{ acquired: true }] };
          }
          locked = false;
          return { rows: [] };
        },
        release() { releases.push("released"); },
      };
    },
  };
  const [first, second] = await Promise.all([
    acquireDatabaseRefreshLock(connectionPool as any),
    acquireDatabaseRefreshLock(connectionPool as any),
  ]);
  assert.ok(first);
  assert.equal(second, null);
  assert.equal(releases.length, 1);
  await first!.query("SELECT pg_advisory_unlock($1)", [1]);
  first!.release();
});
