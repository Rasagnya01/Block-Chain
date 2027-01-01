import { concat, encodePacked, keccak256, type Hex } from "viem";

export interface MerkleUnit {
  batchId: Hex;
  unitId: Hex;
  secret: Hex;
  secretHash: Hex;
  proof: Hex[];
}

export interface MerkleBatchPreview {
  batchId: Hex;
  batchName: string;
  size: number;
  root: Hex;
  units: MerkleUnit[];
}

export interface MerkleTree {
  root: Hex;
  proofs: Hex[][];
}

const BATCH_SIZES = new Set([100, 1000, 10000]);
const BYTES32_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export function normalizeBytes32(value: string, name = "value"): Hex {
  if (!BYTES32_PATTERN.test(value)) {
    throw new Error(`${name} must be a 32-byte hex value (0x followed by 64 hex characters).`);
  }
  return value.toLowerCase() as Hex;
}

function isBytes32(value: unknown): value is Hex {
  return typeof value === "string" && BYTES32_PATTERN.test(value);
}

function randomBytes32(): Hex {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

export function computeSecretHash(secret: string): Hex {
  const normalizedSecret = normalizeBytes32(secret, "secret");
  return keccak256(normalizedSecret);
}

export function computeLeaf(
  batchId: string,
  unitId: string,
  secretHash: string,
): Hex {
  const normalizedBatchId = normalizeBytes32(batchId, "batchId");
  const normalizedUnitId = normalizeBytes32(unitId, "unitId");
  const normalizedSecretHash = normalizeBytes32(secretHash, "secretHash");

  return keccak256(
    encodePacked(
      ["bytes32", "bytes32", "bytes32"],
      [normalizedBatchId, normalizedUnitId, normalizedSecretHash],
    ),
  );
}

export function hashPair(left: string, right: string): Hex {
  const normalizedLeft = normalizeBytes32(left, "left");
  const normalizedRight = normalizeBytes32(right, "right");
  const [first, second] =
    BigInt(normalizedLeft) <= BigInt(normalizedRight)
      ? [normalizedLeft, normalizedRight]
      : [normalizedRight, normalizedLeft];

  return keccak256(concat([first, second]));
}

export function buildMerkleTree(leaves: readonly string[]): MerkleTree {
  if (leaves.length === 0) {
    throw new Error("A Merkle tree must contain at least one leaf.");
  }

  const normalizedLeaves = leaves.map((leaf, index) =>
    normalizeBytes32(leaf, `leaf ${index}`),
  );
  const levels: Hex[][] = [normalizedLeaves];

  while (levels[levels.length - 1].length > 1) {
    const currentLevel = levels[levels.length - 1];
    const nextLevel: Hex[] = [];

    for (let index = 0; index < currentLevel.length; index += 2) {
      const left = currentLevel[index];
      const right = currentLevel[index + 1] ?? left;
      nextLevel.push(hashPair(left, right));
    }

    levels.push(nextLevel);
  }

  const proofs = normalizedLeaves.map((_, leafIndex) => {
    const proof: Hex[] = [];
    let index = leafIndex;

    for (const level of levels.slice(0, -1)) {
      const siblingIndex = index % 2 === 0 ? index + 1 : index - 1;
      proof.push(level[siblingIndex] ?? level[index]);
      index = Math.floor(index / 2);
    }

    return proof;
  });

  return {
    root: levels[levels.length - 1][0],
    proofs,
  };
}

export function verifyMerkleProof(
  leaf: string,
  proof: readonly string[],
  root: string,
): boolean {
  if (!isBytes32(leaf) || !isBytes32(root) || !Array.isArray(proof) || !proof.every(isBytes32)) {
    return false;
  }

  let current = normalizeBytes32(leaf);
  for (const sibling of proof) {
    current = hashPair(current, sibling);
  }

  return current === normalizeBytes32(root);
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
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw new Error("Secure browser randomness is unavailable in this context.");
  }

  const batchId = randomBytes32();
  const baseUnits = Array.from({ length: size }, () => {
    const unitId = randomBytes32();
    const secret = randomBytes32();
    const secretHash = computeSecretHash(secret);

    return {
      batchId,
      unitId,
      secret,
      secretHash,
      proof: [] as Hex[],
    };
  });
  const leaves = baseUnits.map((unit) =>
    computeLeaf(unit.batchId, unit.unitId, unit.secretHash),
  );
  const tree = buildMerkleTree(leaves);
  const units = baseUnits.map((unit, index) => ({
    ...unit,
    proof: tree.proofs[index],
  }));

  return {
    batchId,
    batchName: batchName.trim(),
    size,
    root: tree.root,
    units,
  };
}

export async function verifyMerkleUnit(
  unit: MerkleUnit,
  root: string,
): Promise<boolean> {
  if (
    !unit ||
    !isBytes32(unit.batchId) ||
    !isBytes32(unit.unitId) ||
    !isBytes32(unit.secret) ||
    !isBytes32(unit.secretHash) ||
    !Array.isArray(unit.proof) ||
    !unit.proof.every(isBytes32)
  ) {
    return false;
  }

  const secretHash = computeSecretHash(unit.secret);
  if (secretHash !== normalizeBytes32(unit.secretHash)) {
    return false;
  }

  const leaf = computeLeaf(unit.batchId, unit.unitId, secretHash);
  return verifyMerkleProof(leaf, unit.proof, root);
}
