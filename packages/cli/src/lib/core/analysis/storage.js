import crypto from "node:crypto";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import path from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY = crypto.scryptSync("chekr-analysis-secret-key", "chekr-salt", 32);

/**
 * Encrypt and save analysis data to a file.
 * @param {string} filePath
 * @param {import('chekr').AnalysisRecord} data
 */
export async function saveAnalysis(filePath, data) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  
  const json = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(json, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  // Format: [iv (12 bytes)][tag (16 bytes)][encrypted data]
  const buffer = Buffer.concat([iv, tag, encrypted]);
  
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, buffer);
  await rename(tmpPath, filePath);
}

/**
 * Load and decrypt analysis data from a file.
 * @param {string} filePath
 * @returns {Promise<import('chekr').AnalysisRecord>}
 */
export async function loadAnalysis(filePath) {
  try {
    const buffer = await readFile(filePath);
    
    if (buffer.length < IV_LENGTH + TAG_LENGTH) {
      throw new Error("Invalid analysis file: too short");
    }

    const iv = buffer.subarray(0, IV_LENGTH);
    const tag = buffer.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const encrypted = buffer.subarray(IV_LENGTH + TAG_LENGTH);

    const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw new Error(`Failed to load analysis: ${err.message}`);
  }
}
