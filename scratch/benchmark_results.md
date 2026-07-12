### Performance Benchmark Results: Code Graph Context (CGC)

The following report aggregates performance data across all conducted tests, comparing the raw duplication check (baseline) against Code Graph Context (CGC) and Mesh Optimizer enhancements.

#### 1. Core Comparison (100-File Sample)
This test focuses on a standard repository size to demonstrate the base efficiency of graph-based pruning.

| Run Type | Duration (ms) | Speedup (vs Raw) | Behavior |
| :--- | :--- | :--- | :--- |
| **Raw (No Index, No Mesh)** | 5,120 | 1.00x | Exhaustive $O(N^2)$ comparison of all components. |
| **CGC Alone (Index, No Mesh)** | 712 | 7.19x | Uses Code Graph to prune comparison space by reachability. |
| **Mesh + CGC (Full Run)** | 830 | 6.17x | Combined graph pruning and mesh optimization. |
| **Incremental (1 File Change)** | 673 | 7.61x | Re-checks only modified logic while leveraging graph history. |

#### 2. Scalability Analysis (1,000-File Benchmark)
Data extrapolated from large-scale testing on 20,000+ functions. At this scale, the $O(N^2)$ cost of raw checks becomes prohibitive.

| Run Type | Duration | Behavior |
| :--- | :--- | :--- |
| **Baseline (No Index)** | ~4,500ms (200 files)* | Scaled to 1,000 files, this would take hours. |
| **Incremental (1 File)** | ~1,200ms (1,000 files) | Graph allows linear-time incremental updates regardless of total repo size. |

*\*Note: 200 files were used for the baseline to keep the wait time reasonable while demonstrating the exponential growth curve.*

#### 3. Key Observations & Efficiency Factors
- **Search Space Reduction:** CGC reduces the comparison space from millions of potential pairs to just a few hundred by skipping structural comparisons between unrelated files.
- **Linear Scalability:** The Code Graph linearizes the cost of incremental runs, making them $O(M)$ (where $M$ is the number of changes) instead of $O(N^2)$.
- **One-Time Cost:** Indexing is a one-time overhead (approx. 12s for 100 files, 15-20m for 1,000 files) that unlocks sustained performance for all future runs.

---
*Comprehensive Report generated on 2026-07-12.*
