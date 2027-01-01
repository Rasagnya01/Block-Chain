export interface IpfsPinPayload {
  name: string;
  content: string | File | Blob;
}

export interface IpfsPinOptions {
  jwt?: string;
  fetchImpl?: typeof fetch;
  fallbackOnError?: boolean;
}

export interface IpfsPinResult {
  cid: string;
  uri: `ipfs://${string}`;
  gatewayUrl: string;
  sha256: `0x${string}`;
  mode: "pinata" | "deterministic-fallback";
  warning?: string;
}

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const PINATA_PIN_FILE_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function bytesToHex(bytes: Uint8Array): `0x${string}` {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

async function toBytes(content: string | File | Blob): Promise<Uint8Array> {
  if (typeof content === "string") {
    return new TextEncoder().encode(content);
  }
  const buffer = await content.arrayBuffer();
  return new Uint8Array(buffer);
}

async function computeSha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return new Uint8Array(digest);
}

function buildDeterministicCidV1(sha256Digest: Uint8Array): string {
  // CIDv1 (0x01) + dag-pb codec (0x70) + sha2-256 (0x12) + length 32 (0x20) + 32-byte digest
  // Base32 multibase prefix 'b' yields a deterministic `bafybei...` CID string.
  const cidBytes = new Uint8Array(4 + sha256Digest.length);
  cidBytes[0] = 0x01;
  cidBytes[1] = 0x70;
  cidBytes[2] = 0x12;
  cidBytes[3] = 0x20;
  cidBytes.set(sha256Digest, 4);
  return `b${encodeBase32(cidBytes)}`;
}

export async function pinEvidenceToIpfs(
  payload: IpfsPinPayload,
  options?: IpfsPinOptions,
): Promise<IpfsPinResult> {
  const name = payload.name.trim();
  if (!name) {
    throw new Error("Evidence filename is required.");
  }

  const contentBytes = await toBytes(payload.content);
  if (contentBytes.length === 0) {
    throw new Error("Evidence content cannot be empty.");
  }

  const nameBytes = new TextEncoder().encode(`${name}:`);
  const combined = new Uint8Array(nameBytes.length + contentBytes.length);
  combined.set(nameBytes, 0);
  combined.set(contentBytes, nameBytes.length);
  const digest = await computeSha256Bytes(combined);
  const sha256 = bytesToHex(digest);
  const fallbackCid = buildDeterministicCidV1(digest);

  const jwt =
    options?.jwt?.trim() ||
    (typeof process !== "undefined" ? process.env.PINATA_JWT?.trim() : undefined);

  if (!jwt) {
    return {
      cid: fallbackCid,
      uri: `ipfs://${fallbackCid}`,
      gatewayUrl: `https://ipfs.io/ipfs/${fallbackCid}`,
      sha256,
      mode: "deterministic-fallback",
      warning: "PINATA_JWT is not configured; using deterministic SHA-256 CIDv1 fallback.",
    };
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  try {
    const formData = new FormData();
    const copy = new Uint8Array(contentBytes.byteLength);
    copy.set(contentBytes);
    const blob =
      typeof payload.content === "string"
        ? new Blob([copy], { type: "text/plain;charset=utf-8" })
        : payload.content;
    formData.append("file", blob, name);
    formData.append("pinataMetadata", JSON.stringify({ name }));

    const response = await fetchFn(PINATA_PIN_FILE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Pinata upload failed with HTTP ${response.status}.`);
    }

    const data = (await response.json()) as { IpfsHash?: string };
    if (!data.IpfsHash) {
      throw new Error("Pinata response did not include IpfsHash.");
    }

    return {
      cid: data.IpfsHash,
      uri: `ipfs://${data.IpfsHash}`,
      gatewayUrl: `https://gateway.pinata.cloud/ipfs/${data.IpfsHash}`,
      sha256,
      mode: "pinata",
    };
  } catch (cause) {
    if (options?.fallbackOnError === false) {
      throw cause;
    }
    return {
      cid: fallbackCid,
      uri: `ipfs://${fallbackCid}`,
      gatewayUrl: `https://ipfs.io/ipfs/${fallbackCid}`,
      sha256,
      mode: "deterministic-fallback",
      warning:
        cause instanceof Error
          ? `${cause.message} Using deterministic SHA-256 CIDv1 fallback.`
          : "Pinata upload failed; using deterministic SHA-256 CIDv1 fallback.",
    };
  }
}
