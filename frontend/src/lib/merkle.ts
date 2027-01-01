export interface MerkleUnit {
  unitId: string;
  secret: string;
  proof: string[];
}

export interface MerkleBatchPreview {
  batchId: string;
  batchName: string;
  size: number;
  root: string;
  units: MerkleUnit[];
}

const BATCH_SIZES = new Set([100, 1000, 10000]);

function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function createMerkleBatchPreview(
  batchName: string,
  size: number,
): Promise<MerkleBatchPreview> {
  if (!BATCH_SIZES.has(size)) {
    throw new Error("Batch size must be 100, 1000, or 10000.");
  }
  if (!batchName.trim()) {
    throw new Error("Enter a batch name before generating labels.");
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure browser cryptography is unavailable in this context.");
  }

  const safeName = batchName.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-");
  const batchId = `PB-${safeName}-${Date.now().toString(36).toUpperCase()}-${randomHex(3).toUpperCase()}`;
  const units = Array.from({ length: size }, (_, index) => ({
    unitId: `${batchId}-${String(index + 1).padStart(5, "0")}`,
    secret: randomHex(16),
    proof: [] as string[],
  }));
  const leaves = await Promise.all(
    units.map((unit) => sha256(`${unit.unitId}:${unit.secret}`)),
  );
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const current = levels[levels.length - 1];
    const next = await Promise.all(
      Array.from({ length: Math.ceil(current.length / 2) }, (_, index) =>
        sha256(`${current[index * 2]}:${current[index * 2 + 1] ?? current[index * 2]}`),
      ),
    );
    levels.push(next);
  }

  let proofIndex = 0;
  for (let level = 0; level < levels.length - 1; level += 1) {
    const siblingIndex = proofIndex % 2 === 0 ? proofIndex + 1 : proofIndex - 1;
    units[0].proof.push(levels[level][siblingIndex] ?? levels[level][proofIndex]);
    proofIndex = Math.floor(proofIndex / 2);
  }

  return {
    batchId,
    batchName: batchName.trim(),
    size,
    root: levels[levels.length - 1][0],
    units,
  };
}

export async function verifyMerkleUnit(
  unit: MerkleUnit,
  root: string,
): Promise<boolean> {
  if (
    !unit ||
    !/^[0-9a-f]{64}$/i.test(root) ||
    !/^[0-9a-f]{32}$/i.test(unit.secret) ||
    !Array.isArray(unit.proof) ||
    unit.proof.some((item) => !/^[0-9a-f]{64}$/i.test(item))
  ) {
    return false;
  }

  let current = await sha256(`${unit.unitId}:${unit.secret}`);
  for (const sibling of unit.proof) {
    current = await sha256(`${current}:${sibling}`);
  }
  return current.toLowerCase() === root.toLowerCase();
}
