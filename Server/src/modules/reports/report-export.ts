import { deflateRawSync } from 'node:zlib';

export type ExportRow = Array<string | number>;

export type ExportCellStyle =
  | 'default'
  | 'title'
  | 'subtitle'
  | 'sectionHeader'
  | 'metaLabel'
  | 'metaValue'
  | 'tableHeader'
  | 'tableHeaderCollab'
  | 'cellText'
  | 'cellTextWrap'
  | 'cellCenter'
  | 'cellNumber'
  | 'cellZebraText'
  | 'cellZebraTextWrap'
  | 'cellZebraCenter'
  | 'cellZebraNumber'
  | 'cellCollab'
  | 'cellOnTime'
  | 'cellLate'
  | 'cellOverdue'
  | 'totalLabel'
  | 'totalNumber'
  | 'kpiHighlight'
  | 'kpiDanger';

export type ExportCell =
  | string
  | number
  | {
      value: string | number;
      style?: ExportCellStyle;
    };

export type StyledExportRow = {
  cells: ExportCell[];
  height?: number;
};

export type ExportSheet = {
  name: string;
  colWidths?: number[];
  freezeRow?: number;
  merges?: string[];
  rows: Array<ExportCell[] | StyledExportRow>;
};

const STYLE_INDEX: Record<ExportCellStyle, number> = {
  default: 0,
  title: 1,
  subtitle: 2,
  sectionHeader: 3,
  metaLabel: 4,
  metaValue: 5,
  tableHeader: 6,
  tableHeaderCollab: 7,
  cellText: 8,
  cellTextWrap: 9,
  cellCenter: 10,
  cellNumber: 11,
  cellZebraText: 12,
  cellZebraTextWrap: 13,
  cellZebraCenter: 14,
  cellZebraNumber: 15,
  cellCollab: 16,
  cellOnTime: 17,
  cellLate: 18,
  cellOverdue: 19,
  totalLabel: 20,
  totalNumber: 21,
  kpiHighlight: 22,
  kpiDanger: 23,
};

const xmlEscape = (value: string): string =>
  value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

const sanitizeSheetName = (name: string, index: number): string => {
  const cleaned = name
    .replaceAll(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
};

const csvSafe = (value: string | number): string => {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

export function renderCsv(rows: ExportRow[]): Buffer {
  return Buffer.from(
    `\uFEFF${rows.map((row) => row.map(csvSafe).join(',')).join('\r\n')}\r\n`,
    'utf8',
  );
}

const columnName = (column: number): string => {
  let value = column + 1;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
};

const normalizeCell = (
  cell: ExportCell,
): { value: string | number; style?: ExportCellStyle } =>
  typeof cell === 'object' && cell !== null ? cell : { value: cell };

const stylesXml = (): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="10">` +
  `<font><sz val="10"/><color rgb="FF0F172A"/><name val="Arial"/></font>` + // 0: default
  `<font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>` + // 1: title white bold
  `<font><i/><sz val="9.5"/><color rgb="FF475569"/><name val="Arial"/></font>` + // 2: subtitle italic
  `<font><b/><sz val="11"/><color rgb="FF0F766E"/><name val="Arial"/></font>` + // 3: section teal bold
  `<font><b/><sz val="10"/><color rgb="FF334155"/><name val="Arial"/></font>` + // 4: meta/total bold dark
  `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>` + // 5: header white bold
  `<font><b/><sz val="10"/><color rgb="FF1E3A8A"/><name val="Arial"/></font>` + // 6: collab blue bold
  `<font><b/><sz val="10"/><color rgb="FF047857"/><name val="Arial"/></font>` + // 7: on-time emerald bold
  `<font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Arial"/></font>` + // 8: late amber bold
  `<font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Arial"/></font>` + // 9: overdue red bold
  `</fonts>` +
  `<fills count="11">` +
  `<fill><patternFill patternType="none"/></fill>` + // 0: none
  `<fill><patternFill patternType="gray125"/></fill>` + // 1: required by OOXML
  `<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill>` + // 2: brand teal
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF0FDFA"/><bgColor indexed="64"/></patternFill></fill>` + // 3: soft teal subtitle
  `<fill><patternFill patternType="solid"><fgColor rgb="FFE6F4F1"/><bgColor indexed="64"/></patternFill></fill>` + // 4: section teal tint
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>` + // 5: zebra/meta light slate
  `<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/><bgColor indexed="64"/></patternFill></fill>` + // 6: collab header blue
  `<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>` + // 7: collab cell soft blue
  `<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/><bgColor indexed="64"/></patternFill></fill>` + // 8: on-time soft green
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/><bgColor indexed="64"/></patternFill></fill>` + // 9: late soft amber
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/><bgColor indexed="64"/></patternFill></fill>` + // 10: overdue soft red
  `</fills>` +
  `<borders count="4">` +
  `<border><left/><right/><top/><bottom/><diagonal/></border>` + // 0: none
  `<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>` + // 1: thin grid
  `<border><left/><right/><top/><bottom style="medium"><color rgb="FF0F766E"/></bottom><diagonal/></border>` + // 2: section bottom
  `<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF0F766E"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border>` + // 3: totals top highlight
  `</borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="24">` +
  // 0: default
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  // 1: title
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
  // 2: subtitle
  `<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` +
  // 3: sectionHeader
  `<xf numFmtId="0" fontId="3" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  // 4: metaLabel
  `<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  // 5: metaValue
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` +
  // 6: tableHeader
  `<xf numFmtId="0" fontId="5" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
  // 7: tableHeaderCollab
  `<xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
  // 8: cellText
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  // 9: cellTextWrap
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` +
  // 10: cellCenter
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 11: cellNumber
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  // 12: cellZebraText
  `<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  // 13: cellZebraTextWrap
  `<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` +
  // 14: cellZebraCenter
  `<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 15: cellZebraNumber
  `<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  // 16: cellCollab
  `<xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 17: cellOnTime
  `<xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 18: cellLate
  `<xf numFmtId="0" fontId="8" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 19: cellOverdue
  `<xf numFmtId="0" fontId="9" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 20: totalLabel
  `<xf numFmtId="0" fontId="4" fillId="4" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  // 21: totalNumber
  `<xf numFmtId="0" fontId="4" fillId="4" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
  // 22: kpiHighlight
  `<xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  // 23: kpiDanger
  `<xf numFmtId="0" fontId="9" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

const worksheetXml = (sheet: ExportSheet): string => {
  const sheetView =
    sheet.freezeRow && sheet.freezeRow > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freezeRow}" topLeftCell="A${sheet.freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const colsXml =
    sheet.colWidths && sheet.colWidths.length > 0
      ? `<cols>${sheet.colWidths
          .map(
            (width, index) =>
              `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
          )
          .join('')}</cols>`
      : '';

  const renderedRows = sheet.rows
    .map((rawRow, rowIndex) => {
      const cellsList = Array.isArray(rawRow) ? rawRow : rawRow.cells;
      const heightAttr =
        !Array.isArray(rawRow) && rawRow.height
          ? ` ht="${rawRow.height}" customHeight="1"`
          : '';
      const cells = cellsList
        .map((rawCell, columnIndex) => {
          const { value, style } = normalizeCell(rawCell);
          const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
          const styleAttr = style ? ` s="${STYLE_INDEX[style]}"` : '';
          if (typeof value === 'number') {
            return `<c r="${ref}"${styleAttr}><v>${Number.isFinite(value) ? value : 0}</v></c>`;
          }
          const text = xmlEscape(String(value ?? ''));
          return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}"${heightAttr}>${cells}</row>`;
    })
    .join('');

  const mergesXml =
    sheet.merges && sheet.merges.length > 0
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges
          .map((ref) => `<mergeCell ref="${ref}"/>`)
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetView}<sheetFormatPr defaultRowHeight="20"/>${colsXml}<sheetData>${renderedRows}</sheetData>${mergesXml}</worksheet>`;
};

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

const crc32 = (buffer: Buffer): number => {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value = crcTable[(value ^ byte) & 0xff]! ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
};

const zipStore = (files: Array<{ name: string; content: string }>): Buffer => {
  const now = new Date();
  const dosTime =
    (now.getUTCHours() << 11) |
    (now.getUTCMinutes() << 5) |
    Math.floor(now.getUTCSeconds() / 2);
  const dosDate =
    ((now.getUTCFullYear() - 1980) << 9) |
    ((now.getUTCMonth() + 1) << 5) |
    now.getUTCDate();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const raw = Buffer.from(file.content, 'utf8');
    const compressed = deflateRawSync(raw, { level: 6 });
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
};

export function renderXlsxWorkbook(sheets: ExportSheet[]): Buffer {
  const safeSheets = sheets.length
    ? sheets
    : [{ name: 'Báo cáo', rows: [] as ExportCell[][] }];

  const sheetOverrides = safeSheets
    .map(
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `${sheetOverrides}` +
    `</Types>`;

  const packageRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const sheetNodes = safeSheets
    .map(
      (sheet, index) =>
        `<sheet name="${xmlEscape(sanitizeSheetName(sheet.name, index))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('');

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetNodes}</sheets>` +
    `</workbook>`;

  const sheetRels = safeSheets
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    )
    .join('');

  const styleRelId = `rId${safeSheets.length + 1}`;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `${sheetRels}` +
    `<Relationship Id="${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return zipStore([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: packageRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/styles.xml', content: stylesXml() },
    ...safeSheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      content: worksheetXml(sheet),
    })),
  ]);
}

export function renderXlsx(rows: ExportRow[]): Buffer {
  return renderXlsxWorkbook([{ name: 'Báo cáo', rows }]);
}
