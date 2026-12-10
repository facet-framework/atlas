// Byte limits of one forge repository read. The download limit is a setting
// (extension/settings.mjs); these are its bounds and what follows from them.
export const MIB = 1024 * 1024;
export const DEFAULT_DOWNLOAD_MIB = 64;
export const MIN_DOWNLOAD_MIB = 16;
// The snapshot reaches the reader and the scanner as one JSON string, and V8
// caps a string at 2^29 - 24 characters (about 512 Mi). A snapshot as JSON is
// about as long as its text bytes and a third longer for base64 binaries, so
// 512 MiB cannot be serialized at all. 256 MiB was measured to scan in about
// 17 seconds with 1 GiB of scanner memory and 2.1 GiB peak for the process.
export const MAX_DOWNLOAD_MIB = 256;
// The most bytes one read downloads unless the settings choose otherwise.
export const DOWNLOAD_LIMIT = DEFAULT_DOWNLOAD_MIB * MIB;
// The most bytes the largest allowed setting downloads. A single streamed
// response is bounded by it; the read's own limit stops it earlier.
export const MAX_DOWNLOAD_LIMIT = MAX_DOWNLOAD_MIB * MIB;
// The longest snapshot text handed to the reader, in characters: room for the
// largest download as JSON, below V8's string limit. A snapshot with a base
// comparison carries two file sets and can still exceed it.
export const SNAPSHOT_TEXT_LIMIT = 384 * MIB;
