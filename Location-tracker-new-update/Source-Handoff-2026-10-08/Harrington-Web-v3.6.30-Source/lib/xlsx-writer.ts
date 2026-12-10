import { deflateRawSync } from "node:zlib";

export type XlsxCell = { value: string | number | null; style?: number };
export type XlsxSheet = {
  name: string;
  rows: XlsxCell[][];
  widths?: number[];
  merges?: string[];
  freeze?: { row: number; column?: number };
  autoFilter?: string;
  landscape?: boolean;
};

function xml(value: unknown): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function columnName(value: number): string {
  let result = "";
  for (let column = value; column > 0; column = Math.floor((column - 1) / 26)) result = String.fromCharCode(65 + ((column - 1) % 26)) + result;
  return result;
}

function worksheetXml(sheet: XlsxSheet): string {
  const rows = sheet.rows.map((row, rowIndex) => {
    const cells = row.map((cell, columnIndex) => {
      if (cell.value == null) return "";
      const reference = `${columnName(columnIndex + 1)}${rowIndex + 1}`;
      const style = cell.style == null ? "" : ` s=\"${cell.style}\"`;
      if (typeof cell.value === "number" && Number.isFinite(cell.value)) return `<c r=\"${reference}\"${style}><v>${cell.value}</v></c>`;
      return `<c r=\"${reference}\"${style} t=\"inlineStr\"><is><t xml:space=\"preserve\">${xml(cell.value)}</t></is></c>`;
    }).join("");
    return `<row r=\"${rowIndex + 1}\">${cells}</row>`;
  }).join("");
  const columns = sheet.widths?.length ? `<cols>${sheet.widths.map((width, index) => `<col min=\"${index + 1}\" max=\"${index + 1}\" width=\"${width}\" customWidth=\"1\"/>`).join("")}</cols>` : "";
  const merges = sheet.merges?.length ? `<mergeCells count=\"${sheet.merges.length}\">${sheet.merges.map((reference) => `<mergeCell ref=\"${reference}\"/>`).join("")}</mergeCells>` : "";
  const freeze = sheet.freeze
    ? `<sheetViews><sheetView workbookViewId=\"0\" showGridLines=\"0\"><pane${sheet.freeze.column ? ` xSplit=\"${sheet.freeze.column}\"` : ""} ySplit=\"${sheet.freeze.row}\" topLeftCell=\"${columnName((sheet.freeze.column ?? 0) + 1)}${sheet.freeze.row + 1}\" activePane=\"bottomRight\" state=\"frozen\"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId=\"0\" showGridLines=\"0\"/></sheetViews>`;
  return `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">${freeze}<sheetFormatPr defaultRowHeight=\"20\"/>${columns}<sheetData>${rows}</sheetData>${sheet.autoFilter ? `<autoFilter ref=\"${xml(sheet.autoFilter)}\"/>` : ""}${merges}<pageMargins left=\"0.25\" right=\"0.25\" top=\"0.45\" bottom=\"0.45\" header=\"0.2\" footer=\"0.2\"/><pageSetup orientation=\"${sheet.landscape === false ? "portrait" : "landscape"}\" fitToWidth=\"1\" fitToHeight=\"0\"/></worksheet>`;
}

const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="5"><font><sz val="10"/><name val="Arial"/><color rgb="FF17312B"/></font><font><b/><sz val="18"/><name val="Arial"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="10"/><name val="Arial"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="9"/><name val="Arial"/><color rgb="FF0E7258"/></font><font><b/><sz val="9"/><name val="Arial"/><color rgb="FFA53D35"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF083D32"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F2ED"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFBE9E7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F1"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFC99A3B"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="10" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files: Array<{ name: string; content: string | Buffer }>, timestamp: Date): Buffer {
  const localParts: Buffer[] = []; const centralParts: Buffer[] = []; let offset = 0;
  const dosTime = ((timestamp.getHours() & 31) << 11) | ((timestamp.getMinutes() & 63) << 5) | Math.floor(timestamp.getSeconds() / 2);
  const dosDate = (((timestamp.getFullYear() - 1980) & 127) << 9) | (((timestamp.getMonth() + 1) & 15) << 5) | (timestamp.getDate() & 31);
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8"); const input = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, "utf8"); const compressed = deflateRawSync(input, { level: 6 }); const checksum = crc32(input);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(checksum, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(input.length, 22); local.writeUInt16LE(name.length, 26); localParts.push(local, name, compressed);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(checksum, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(input.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42); centralParts.push(central, name); offset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralDirectory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

export function createXlsx(sheets: XlsxSheet[], createdAt: Date): Buffer {
  const sheetEntries = sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, content: worksheetXml(sheet) }));
  const workbookSheets = sheets.map((sheet, index) => `<sheet name=\"${xml(sheet.name)}\" sheetId=\"${index + 1}\" r:id=\"rId${index + 1}\"/>`).join("");
  const workbookRels = sheets.map((_sheet, index) => `<Relationship Id=\"rId${index + 1}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet${index + 1}.xml\"/>`).join("");
  const overrides = sheets.map((_sheet, index) => `<Override PartName=\"/xl/worksheets/sheet${index + 1}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>`).join("");
  return zip([
    { name: "[Content_Types].xml", content: `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/><Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>${overrides}</Types>` },
    { name: "_rels/.rels", content: `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>` },
    { name: "docProps/core.xml", content: `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:creator>Harrington CRM</dc:creator><dc:title>Employee attendance review</dc:title><dcterms:created xsi:type=\"dcterms:W3CDTF\">${createdAt.toISOString()}</dcterms:created></cp:coreProperties>` },
    { name: "xl/workbook.xml", content: `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>${workbookSheets}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", content: `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">${workbookRels}<Relationship Id=\"rId${sheets.length + 1}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>` },
    { name: "xl/styles.xml", content: stylesXml }, ...sheetEntries,
  ], createdAt);
}
