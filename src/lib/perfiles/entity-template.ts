import { inflateRawSync } from "node:zlib";
import { applyTemplateVariables, zipFiles } from "./docx";

interface ZipEntry {
  name: string;
  data: Buffer;
}

function readUInt32LE(buf: Buffer, offset: number): number {
  return buf.readUInt32LE(offset);
}

function readUInt16LE(buf: Buffer, offset: number): number {
  return buf.readUInt16LE(offset);
}

export function unzip(buffer: Buffer): ZipEntry[] {
  let eocd = -1;
  const scanFrom = Math.max(0, buffer.length - 22 - 0xffff);
  for (let index = buffer.length - 22; index >= scanFrom; index -= 1) {
    if (readUInt32LE(buffer, index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) return [];

  const count = readUInt16LE(buffer, eocd + 10);
  let offset = readUInt32LE(buffer, eocd + 16);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || readUInt32LE(buffer, offset) !== 0x02014b50) break;
    const method = readUInt16LE(buffer, offset + 10);
    const compressedSize = readUInt32LE(buffer, offset + 20);
    const nameLen = readUInt16LE(buffer, offset + 28);
    const extraLen = readUInt16LE(buffer, offset + 30);
    const commentLen = readUInt16LE(buffer, offset + 32);
    const localOffset = readUInt32LE(buffer, offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    if (localOffset + 30 <= buffer.length && readUInt32LE(buffer, localOffset) === 0x04034b50) {
      const localNameLen = readUInt16LE(buffer, localOffset + 26);
      const localExtraLen = readUInt16LE(buffer, localOffset + 28);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = buffer.subarray(start, start + compressedSize);
      const data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
      entries.push({ name, data });
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries.filter((entry) => entry.name.length > 0 && !entry.name.endsWith("/"));
}

function expandRepeating(xml: string, block: string, rows: Record<string, string>[]): string {
  const open = `{{#${block}}}`;
  const close = `{{/${block}}}`;
  const start = xml.indexOf(open);
  const end = xml.indexOf(close);
  if (start < 0 || end < 0 || end < start) return xml;
  const inner = xml.slice(start + open.length, end);
  const rendered = rows.map((row) => applyTemplateVariables(inner, row)).join("");
  return xml.slice(0, start) + rendered + xml.slice(end + close.length);
}

export interface EntityTemplateData {
  variables: Record<string, string>;
  experiencias: Record<string, string>[];
  estudios: Record<string, string>[];
  certificaciones: Record<string, string>[];
  acreditaciones: Record<string, string>[];
}

export function applyEntityTemplate(templateBytes: Buffer, data: EntityTemplateData): Buffer {
  const entries = unzip(templateBytes);
  if (!entries.length) {
    throw new Error("La plantilla DOCX de entidad no se pudo leer.");
  }
  const next = entries.map((entry) => {
    if (!entry.name.endsWith(".xml")) return entry;
    let xml = entry.data.toString("utf8");
    xml = expandRepeating(xml, "experiencias", data.experiencias);
    xml = expandRepeating(xml, "estudios", data.estudios);
    xml = expandRepeating(xml, "certificaciones", data.certificaciones);
    xml = expandRepeating(xml, "acreditaciones", data.acreditaciones);
    xml = applyTemplateVariables(xml, data.variables);
    return { name: entry.name, data: Buffer.from(xml) };
  });
  return zipFiles(next);
}
