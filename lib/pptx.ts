import { inflateRawSync } from "node:zlib";

type ZipEntry = { compressed: number; size: number; method: number; offset: number; flags: number };
const maxXmlBytes = 131_072;

function zipDirectory(bytes: Buffer) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return null;
  let end = bytes.length - 22;
  const earliest = Math.max(0, end - 65535);
  while (end >= earliest &&
    (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)) end--;
  if (end < earliest || bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0) return null;
  let offset = bytes.readUInt32LE(end + 16);
  const centralStart = offset;
  if (offset + bytes.readUInt32LE(end + 12) !== end) return null;
  const entries = new Map<string, ZipEntry>();
  while (offset + 46 <= end) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) return null;
    const nameLength = bytes.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    if (next > end) return null;
    const local = bytes.readUInt32LE(offset + 42);
    if (local + 30 > centralStart || bytes.readUInt32LE(local) !== 0x04034b50) return null;
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const compressed = bytes.readUInt32LE(offset + 20);
    if (start + compressed > centralStart) return null;
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nameLength);
    if (entries.has(name)) return null;
    entries.set(name, {
      compressed, size: bytes.readUInt32LE(offset + 24), method: bytes.readUInt16LE(offset + 10),
      flags: bytes.readUInt16LE(offset + 8), offset: start,
    });
    offset = next;
  }
  return offset === end ? entries : null;
}

export function isPowerPoint(bytes: Buffer) {
  const entries = zipDirectory(bytes);
  return !!entries?.has("[Content_Types].xml") && entries.has("ppt/presentation.xml");
}

function readXml(bytes: Buffer, entry?: ZipEntry) {
  if (!entry || entry.size > maxXmlBytes || (entry.flags & 1) !== 0) return "";
  const source = bytes.subarray(entry.offset, entry.offset + entry.compressed);
  try {
    const result = entry.method === 8 ? inflateRawSync(source, { maxOutputLength: maxXmlBytes }) :
      entry.method === 0 ? source : null;
    return result?.length === entry.size ? result.toString("utf8") : "";
  } catch {
    return "";
  }
}

function slideOrder(entries: Map<string, ZipEntry>, bytes: Buffer) {
  const relations = readXml(bytes, entries.get("ppt/_rels/presentation.xml.rels"));
  const index = readXml(bytes, entries.get("ppt/presentation.xml"));
  const idToPath = new Map<string, string>();
  for (const [tag] of relations.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const id = tag.match(/\bId=["']([^"']+)["']/)?.[1];
    const target = tag.match(/\bTarget=["']\/?(?:ppt\/)?(slides\/slide\d+\.xml)["']/)?.[1];
    if (id && target) idToPath.set(id, "ppt/" + target);
  }
  const paths = [...index.matchAll(/<(?:\w+:)?sldId\b[^>]*\br:id=["']([^"']+)["'][^>]*>/g)]
    .map(match => idToPath.get(match[1])).filter((name): name is string => !!name);
  return paths.length ? paths : [...entries.keys()].filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function plainText(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-f]+);/gi, (_, key: string) => {
    if (!key.startsWith("#")) return entities[key] ?? "";
    const hex = key[1]?.toLowerCase() === "x";
    const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }).trim();
}

export function powerpointText(bytes: Buffer) {
  const entries = zipDirectory(bytes);
  if (!entries) return { slides: [], total: 0 };
  const paths = slideOrder(entries, bytes);
  const slides = paths.slice(0, 40).map((path, index) => ({
    number: index + 1,
    text: [...readXml(bytes, entries.get(path)).matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)]
      .slice(0, 60).map(match => plainText(match[1]).slice(0, 500)).filter(Boolean),
  }));
  return { slides, total: paths.length };
}
