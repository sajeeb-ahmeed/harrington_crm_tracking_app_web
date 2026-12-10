import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const inputRoot = path.resolve(process.argv[2] || 'migration/source/harrington_qa');
const outputRoot = path.resolve(process.argv[3] || 'migration/prepared');
const jsonRoot = path.join(outputRoot, 'json');
const filesRoot = path.join(outputRoot, 'files');
await mkdir(jsonRoot, { recursive: true });
await mkdir(filesRoot, { recursive: true });

function int64(buffer, offset) {
  const value = buffer.readBigInt64LE(offset);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
}
function cstring(buffer, state) {
  const end = buffer.indexOf(0, state.offset);
  if (end < 0) throw new Error('Invalid BSON cstring');
  const value = buffer.toString('utf8', state.offset, end);
  state.offset = end + 1;
  return value;
}
function valueByType(type, buffer, state) {
  switch (type) {
    case 0x01: { const v = buffer.readDoubleLE(state.offset); state.offset += 8; return v; }
    case 0x02: { const len = buffer.readInt32LE(state.offset); state.offset += 4; const v = buffer.toString('utf8', state.offset, state.offset + len - 1); state.offset += len; return v; }
    case 0x03: return document(buffer, state, false);
    case 0x04: return document(buffer, state, true);
    case 0x05: { const len = buffer.readInt32LE(state.offset); state.offset += 4; const subtype = buffer[state.offset++]; const data = buffer.subarray(state.offset, state.offset + len); state.offset += len; return { $binary: { base64: data.toString('base64'), subType: subtype.toString(16).padStart(2,'0') } }; }
    case 0x06: return { $undefined: true };
    case 0x07: { const v = buffer.subarray(state.offset, state.offset + 12).toString('hex'); state.offset += 12; return { $oid: v }; }
    case 0x08: return buffer[state.offset++] !== 0;
    case 0x09: { const ms = int64(buffer, state.offset); state.offset += 8; return { $date: typeof ms === 'number' ? new Date(ms).toISOString() : ms }; }
    case 0x0A: return null;
    case 0x0B: { const pattern = cstring(buffer, state); const options = cstring(buffer, state); return { $regularExpression: { pattern, options } }; }
    case 0x0C: { const len = buffer.readInt32LE(state.offset); state.offset += 4; const ns = buffer.toString('utf8', state.offset, state.offset + len - 1); state.offset += len; const id = buffer.subarray(state.offset, state.offset + 12).toString('hex'); state.offset += 12; return { $dbPointer: { namespace: ns, id } }; }
    case 0x0D:
    case 0x0E: { const len = buffer.readInt32LE(state.offset); state.offset += 4; const v = buffer.toString('utf8', state.offset, state.offset + len - 1); state.offset += len; return v; }
    case 0x0F: { const total = buffer.readInt32LE(state.offset); const start = state.offset; state.offset += 4; const codeLen = buffer.readInt32LE(state.offset); state.offset += 4; const code = buffer.toString('utf8', state.offset, state.offset + codeLen - 1); state.offset += codeLen; const scope = document(buffer, state, false); state.offset = start + total; return { $code: code, $scope: scope }; }
    case 0x10: { const v = buffer.readInt32LE(state.offset); state.offset += 4; return v; }
    case 0x11: { const inc = buffer.readUInt32LE(state.offset); const t = buffer.readUInt32LE(state.offset + 4); state.offset += 8; return { $timestamp: { t, i: inc } }; }
    case 0x12: { const v = int64(buffer, state.offset); state.offset += 8; return typeof v === 'number' ? v : { $numberLong: v }; }
    case 0x13: { const hex = buffer.subarray(state.offset, state.offset + 16).toString('hex'); state.offset += 16; return { $numberDecimalBytes: hex }; }
    case 0x7F: return { $maxKey: 1 };
    case 0xFF: return { $minKey: 1 };
    default: throw new Error(`Unsupported BSON type 0x${type.toString(16)}`);
  }
}
function document(buffer, state, asArray) {
  const start = state.offset;
  const length = buffer.readInt32LE(start);
  const end = start + length;
  state.offset += 4;
  const result = {};
  while (state.offset < end - 1) {
    const type = buffer[state.offset++];
    const key = cstring(buffer, state);
    result[key] = valueByType(type, buffer, state);
  }
  if (buffer[state.offset] !== 0) throw new Error('Invalid BSON terminator');
  state.offset = end;
  if (!asArray) return result;
  return Object.keys(result).sort((a,b)=>Number(a)-Number(b)).map((key)=>result[key]);
}
function decodeBson(buffer) {
  const rows = [];
  const state = { offset: 0 };
  while (state.offset < buffer.length) rows.push(document(buffer, state, false));
  return rows;
}
function oid(value) { return value?.$oid ?? String(value ?? ''); }
function binary(value) { return Buffer.from(value?.$binary?.base64 ?? '', 'base64'); }
function safeExt(filename='') { return path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g,'').slice(0,12); }

const names = (await readdir(inputRoot)).filter((n)=>n.endsWith('.bson')).sort();
const decoded = new Map();
const report = { generatedAt: new Date().toISOString(), source: inputRoot, collections: {}, gridFs: {} };
for (const name of names) {
  const collection = name.slice(0,-5);
  const buffer = await readFile(path.join(inputRoot,name));
  const rows = buffer.length ? decodeBson(buffer) : [];
  decoded.set(collection, rows);
  report.collections[collection] = rows.length;
  await writeFile(path.join(jsonRoot, `${collection}.json`), JSON.stringify(rows, null, 2));
}

const manifest = [];
for (const bucket of ['profilePhotos','chatAttachments']) {
  const files = decoded.get(`${bucket}.files`) || [];
  const chunks = decoded.get(`${bucket}.chunks`) || [];
  const grouped = new Map();
  for (const chunk of chunks) {
    const id = oid(chunk.files_id);
    const list = grouped.get(id) || [];
    list.push(chunk); grouped.set(id,list);
  }
  let bytes = 0;
  for (const file of files) {
    const id = oid(file._id);
    const parts = (grouped.get(id) || []).sort((a,b)=>(a.n??0)-(b.n??0)).map((c)=>binary(c.data));
    const body = Buffer.concat(parts);
    const expected = Number(file.length ?? body.length);
    if (body.length !== expected) throw new Error(`${bucket}/${id}: expected ${expected} bytes, reconstructed ${body.length}`);
    const originalName = String(file.filename || `${id}.bin`);
    const storedName = `${id}${safeExt(originalName)}`;
    const relativePath = path.posix.join(bucket, storedName);
    const target = path.join(filesRoot, bucket, storedName);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
    bytes += body.length;
    manifest.push({
      id, bucket, ownerUserId: String(file.metadata?.userId ?? file.metadata?.ownerUserId ?? '') || null,
      originalName, storedName, mimeType: String(file.contentType ?? file.metadata?.mimeType ?? 'application/octet-stream'),
      sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), relativePath,
      metadata: file.metadata ?? {}, createdAt: file.uploadDate?.$date ?? file.uploadDate ?? new Date().toISOString(),
    });
  }
  report.gridFs[bucket] = { files: files.length, chunks: chunks.length, bytes };
}
await writeFile(path.join(outputRoot,'files-manifest.json'), JSON.stringify(manifest,null,2));
await writeFile(path.join(outputRoot,'source-counts.json'), JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
