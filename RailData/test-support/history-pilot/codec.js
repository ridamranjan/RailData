"use strict";
const { createHash } = require("node:crypto");
const { deflateSync, inflateSync } = require("node:zlib");

const VERSION = 1;
const HEADER = 37;
const LIMIT = 16 * 1024 * 1024;

function fail(reason) {
    throw new Error("History payload: " + reason);
}
function hash(bytes) {
    return createHash("sha256").update(bytes).digest();
}
function utf8(bytes) {
    const text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) fail("invalid UTF-8");
    return text;
}
function encode(text) {
    if (text === null) return null;
    if (typeof text !== "string") fail("expected TEXT");
    if (Buffer.byteLength(text) > LIMIT) fail("size limit exceeded");
    const bytes = Buffer.from(text);
    if (bytes.toString() !== text) fail("invalid Unicode");
    const header = Buffer.alloc(HEADER);
    header[0] = VERSION;
    header.writeUInt32BE(bytes.length, 1);
    hash(bytes).copy(header, 5);
    return Buffer.concat([header, deflateSync(bytes, { level: 6 })]);
}
function decode(value) {
    if (value === null || typeof value === "string") return value;
    if (!(value instanceof Uint8Array)) fail("unsupported storage type");
    const frame = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (frame.length < HEADER) fail("truncated header");
    if (frame[0] !== VERSION) fail("unsupported version " + frame[0]);
    const length = frame.readUInt32BE(1);
    if (length > LIMIT) fail("size limit exceeded");
    const stream = frame.subarray(HEADER);
    let result;
    try {
        result = inflateSync(stream, { info: true, maxOutputLength: Math.max(1, length) });
    } catch (cause) {
        throw new Error("History payload: invalid stream or length", { cause });
    }
    if (result.engine.bytesWritten !== stream.length) fail("trailing bytes");
    if (result.buffer.length !== length) fail("length mismatch");
    if (!hash(result.buffer).equals(frame.subarray(5, HEADER))) fail("checksum mismatch");
    return utf8(result.buffer);
}

// Read TEXT as bytes to detect invalid UTF-8 rather than accepting replacement characters.
function unpack(row) {
    try {
        if (row.kind === "text") return utf8(Buffer.from(row.payload));
        if (row.kind === "null" || row.kind === "blob") return decode(row.payload);
        fail("unsupported SQLite type");
    } catch (cause) {
        throw new Error("History id " + row.id + ": " + cause.message, { cause });
    }
}
const columns =
    "id,train_no,provider,fetched_at,replaced_at,typeof(payload) kind,CAST(payload AS BLOB) payload";
function* records(db) {
    const query = db.prepare("SELECT " + columns + " FROM history ORDER BY id");
    query.setReadBigInts(true);
    for (const row of query.iterate()) {
        const { kind, ...record } = row;
        record.payload = unpack(row);
        yield record;
    }
}
// IDs are decimal strings in exports so readers cannot round 64-bit keys.
function* exportLines(db) {
    for (const row of records(db)) yield JSON.stringify({ ...row, id: String(row.id) }) + "\n";
}
function audit(db) {
    const groups = new Map();
    for (const row of records(db)) {
        if (!groups.has(row.provider))
            groups.set(row.provider, { provider: row.provider, rows: 0, invalid_payload: 0, nulls: 0 });
        const counts = groups.get(row.provider);
        counts.rows++;
        if (row.payload === null) counts.nulls++;
        else {
            try {
                JSON.parse(row.payload);
            } catch {
                counts.invalid_payload++;
            }
        }
    }
    return [...groups.values()];
}
module.exports = { encode, decode, LIMIT, columns, unpack, records, exportLines, audit };
