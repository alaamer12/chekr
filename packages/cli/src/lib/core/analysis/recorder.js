import path from "node:path";
import { AnalysisManager } from "../../analysis-manager.js";

/**
 * Recorder for chekr analysis metrics.
 */
export class AnalysisRecorder {
  /**
   * @param {string} cwd
   * @param {string} [analysisFile]
   * @param {object} [analysisConfig]
   */
  constructor(cwd, analysisFile = ".chekr-analysis", analysisConfig = {}) {
    this.cwd = cwd;
    this.filePath = path.isAbsolute(analysisFile) ? analysisFile : path.join(cwd, analysisFile);
    this.manager = new AnalysisManager(this.filePath);
    this.analysisConfig = analysisConfig;
    /** @type {import('chekr').StepAnalysis[]} */
    this.currentRun = [];
  }

  /**
   * Record metrics for a single step.
   * @param {object} params
   * @param {import('chekr').CheckId} params.stepId
   * @param {number} params.stepNumber
   * @param {string} params.name
   * @param {import('chekr').StepStatus} params.status
   * @param {number} params.duration
   * @param {number} params.filesChecked
   * @param {number} params.totalViolations
   * @param {number} [params.ignoreCount]
   * @param {Record<string, any>} [params.config]
   * @param {import('chekr').StepAnalysis[]} [params.children]
   * @param {Set<string>} params.failedFiles
   */
  recordStep({
    stepId,
    stepNumber,
    name,
    status,
    duration,
    filesChecked,
    totalViolations,
    ignoreCount = 0,
    config,
    children,
    failedFiles,
  }) {
    const failCount = failedFiles.size;
    const passCount = Math.max(0, filesChecked - failCount - ignoreCount);

    this.currentRun.push({
      stepId,
      stepNumber,
      name,
      status,
      timestamp: new Date().toISOString(),
      duration,
      filesChecked,
      passCount,
      failCount,
      ignoreCount,
      totalViolations,
      config,
      children,
    });
  }

  /**
   * Persist the current run metrics to storage.
   */
  async flush() {
    if (this.currentRun.length === 0) return;

    const data = await this.manager.load();
    const updatedRuns = [...data.runs, ...this.currentRun];

    await this.manager.save({ ...data, runs: updatedRuns });

    if (this.analysisConfig.retention) {
      await this.manager.applyRetentionPolicy(this.analysisConfig.retention);
    }

    this.currentRun = [];
  }

  /**
   * Get all recorded analysis history.
   * @returns {Promise<import('chekr').StepAnalysis[]>}
   */
  async getHistory() {
    return loadAnalysis(this.filePath);
  }
}
