import { loadAnalysis, saveAnalysis } from "./core/analysis/storage.js";

/**
 * Manages analysis history, retention policies, and aggregate snapshots.
 */
export class AnalysisManager {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this.filePath = filePath;
  }

  /**
   * Loads the current analysis data, migrating legacy array format if needed.
   * @returns {Promise<{runs: import('chekr').StepAnalysis[], aggregates: Record<string, any>}>}
   */
  async load() {
    const data = await loadAnalysis(this.filePath);

    // Migration: Handle legacy array format
    if (Array.isArray(data)) {
      return {
        runs: data,
        aggregates: {},
      };
    }

    return data || { runs: [], aggregates: {} };
  }

  /**
   * Persists the analysis data.
   * @param {{runs: import('chekr').StepAnalysis[], aggregates: Record<string, any>}} data
   */
  async save(data) {
    await saveAnalysis(this.filePath, data);
  }

  /**
   * Applies retention policy and updates aggregates.
   * @param {object} config
   * @param {number} [config.maxDays]
   * @param {number} [config.maxRecords]
   */
  async applyRetentionPolicy({ maxDays, maxRecords }) {
    const data = await this.load();

    // 1. Update Aggregates (Snapshotting)
    // For now, simple approach: just keep what we have or update based on new runs
    // (Logic to be expanded if we need more complex aggregation)

    // 2. Prune Runs
    let { runs } = data;

    if (maxDays) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - maxDays);
      runs = runs.filter((run) => new Date(run.timestamp) > cutoff);
    }

    if (maxRecords && runs.length > maxRecords) {
      runs = runs.slice(-maxRecords);
    }

    await this.save({ ...data, runs });
  }

  /**
   * Manually prune history.
   * @param {object} criteria
   * @param {string} [criteria.stepId]
   * @param {boolean} [criteria.all]
   * @returns {Promise<number>} Number of records pruned.
   */
  async prune({ stepId, all = false }) {
    const data = await this.load();
    const originalLength = data.runs.length;

    if (all) {
      data.runs = [];
    } else if (stepId) {
      data.runs = data.runs.filter((r) => r.stepId !== stepId && r.name !== stepId);
    }

    await this.save(data);
    return originalLength - data.runs.length;
  }
}
